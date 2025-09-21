'use strict';

/**
 * backend/index.cjs
 * Robust backend for decentralized-file-dapp
 *
 * - Overwrite existing file with this content
 * - Requires .env with JWT_SECRET and Pinata credentials (PINATA_JWT recommended)
 * - Install: npm i express jsonwebtoken ethers multer cors ipfs-http-client dotenv
 */

const express = require('express');
const jwt = require('jsonwebtoken');
const { ethers } = require('ethers');
const multer = require('multer');
const cors = require('cors');
require('dotenv').config();

const APP_PORT = process.env.PORT || 4000;
const JWT_SECRET = process.env.JWT_SECRET || 'dev-secret-change-me';
const IPFS_API_URL = process.env.IPFS_API_URL || 'https://api.pinata.cloud';

let createIpfsClient = null;
let ipfsClient = null;

async function initIpfsClient() {
  try {
    const ipfsModule = require('ipfs-http-client');
    createIpfsClient = (typeof ipfsModule === 'function') ? ipfsModule : ipfsModule.create;
  } catch (e) {
    try {
      const mod = await import('ipfs-http-client');
      createIpfsClient = mod.create;
    } catch (err) {
      console.error('Failed to load ipfs-http-client:', err);
      throw err;
    }
  }

  const options = { url: IPFS_API_URL };

  if (process.env.PINATA_JWT) {
    options.headers = { authorization: `Bearer ${process.env.PINATA_JWT}` };
    console.log('Using Pinata JWT for IPFS auth');
  } else if (process.env.PINATA_API_KEY && process.env.PINATA_API_SECRET) {
    const auth = 'Basic ' + Buffer.from(`${process.env.PINATA_API_KEY}:${process.env.PINATA_API_SECRET}`).toString('base64');
    options.headers = { authorization: auth };
    console.log('Using Pinata API Key/Secret for IPFS auth');
  } else {
    console.warn('No Pinata credentials found — attempting unauthenticated IPFS access (may fail).');
  }

  ipfsClient = createIpfsClient(options);
  console.log('IPFS client initialized ->', IPFS_API_URL);
}

async function startServer() {
  await initIpfsClient();

  const app = express();
  app.use(cors({ origin: true }));
  app.use(express.json());

  // Request logging
  app.use((req, res, next) => {
    const ua = req.get('User-Agent') || '';
    console.log(`[REQ] ${new Date().toISOString()} ${req.method} ${req.originalUrl} - UA: ${ua}`);
    next();
  });

  // Dev CSP + CORS headers
  app.use((req, res, next) => {
    const csp = [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
      "style-src 'self' 'unsafe-inline'",
      "connect-src 'self' http://localhost:4000 https://api.pinata.cloud https://gateway.pinata.cloud ws://localhost:*",
      "img-src 'self' data: https://gateway.pinata.cloud",
      "font-src 'self' data:",
      "object-src 'none'",
      "base-uri 'self'"
    ].join('; ');
    res.setHeader('Content-Security-Policy', csp);
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,DELETE,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization');
    if (req.method === 'OPTIONS') return res.sendStatus(200);
    next();
  });

  app.get('/', (req, res) => res.send('<h3>Backend running</h3><p>Use frontend to interact.</p>'));

  app.get('/.well-known/appspecific/com.chrome.devtools.json', (req, res) => res.json({ ok: true, note: 'devtools probe handled by backend' }));

  // In-memory stores (demo)
  const nonces = new Map();
  const filesMeta = new Map();

  const upload = multer({ storage: multer.memoryStorage() });

  app.get('/health', (req, res) => res.json({ ok: true, time: Date.now() }));

  // Auth: nonce
  app.post('/auth/nonce', (req, res) => {
    const address = (req.body && req.body.address);
    if (!address) return res.status(400).json({ error: 'address required' });
    const nonce = `Login nonce: ${Math.floor(Math.random() * 1e9)} at ${Date.now()}`;
    nonces.set(address.toLowerCase(), nonce);
    console.log('[AUTH NONCE] for', address, 'nonce:', nonce);
    return res.json({ nonce });
  });

  // Auth: verify
  app.post('/auth/verify', (req, res) => {
    const address = (req.body && req.body.address) || null;
    const signature = (req.body && req.body.signature) || null;
    if (!address || !signature) return res.status(400).json({ error: 'address & signature required' });

    const storedNonce = nonces.get(address.toLowerCase());
    if (!storedNonce) return res.status(400).json({ error: 'nonce not found — call /auth/nonce first' });

    try {
      let recovered;
      if (typeof ethers.verifyMessage === 'function') {
        // v6
        try {
          recovered = ethers.verifyMessage(storedNonce, signature);
        } catch (e1) {
          // try bytes form
          try {
            recovered = ethers.verifyMessage(ethers.utils.arrayify(storedNonce), signature);
          } catch (e2) {
            throw e2;
          }
        }
      } else if (ethers.utils && typeof ethers.utils.verifyMessage === 'function') {
        // v5
        try {
          recovered = ethers.utils.verifyMessage(storedNonce, signature);
        } catch (e1) {
          try {
            recovered = ethers.utils.verifyMessage(ethers.utils.arrayify(storedNonce), signature);
          } catch (e2) {
            throw e2;
          }
        }
      } else {
        console.error('No verifyMessage on ethers');
        return res.status(500).json({ error: 'server ethers mismatch' });
      }

      console.log('[AUTH VERIFY] address:', address);
      console.log('[AUTH VERIFY] storedNonce:', storedNonce);
      console.log('[AUTH VERIFY] recovered:', recovered);

      if (recovered.toLowerCase() !== address.toLowerCase()) {
        return res.status(401).json({ error: 'signature mismatch' });
      }

      const token = jwt.sign({ address: address.toLowerCase() }, JWT_SECRET, { expiresIn: '6h' });
      nonces.delete(address.toLowerCase());
      return res.json({ token });
    } catch (err) {
      console.error('verify error', err && (err.stack || err));
      return res.status(400).json({ error: 'verification failed' });
    }
  });

  // auth middleware
  function requireAuth(req, res, next) {
    const token = (req.headers.authorization || '').split(' ')[1];
    if (!token) return res.status(401).json({ error: 'missing token' });
    try {
      const payload = jwt.verify(token, JWT_SECRET);
      req.user = payload;
      next();
    } catch (err) {
      console.warn('[AUTH] token invalid/expired', err && err.message);
      return res.status(401).json({ error: 'invalid or expired token' });
    }
  }

  // Upload handler with tolerant signature verification (tries both forms)
  // Replace your existing upload handler with this block:
const FormData = require('form-data');
const backendAxios = require('axios');

app.post('/files', requireAuth, upload.single('file'), async (req, res) => {
  try {
    console.log('[UPLOAD] incoming', {
      owner: req.user && req.user.address,
      file: req.file ? { name: req.file.originalname, size: req.file.size } : null,
      bodyKeys: Object.keys(req.body || {})
    });

    const ownerAddr = req.user.address;
    const fileHash = req.body && req.body.fileHash;
    const signature = req.body && req.body.signature;
    if (!fileHash || !signature) return res.status(400).json({ error: 'fileHash & signature required' });
    if (!req.file || !req.file.buffer) return res.status(400).json({ error: 'file required' });

    // ------------- tolerant signature verification -------------
    let recovered;
    try {
      if (typeof ethers.verifyMessage === 'function') {
        try { recovered = ethers.verifyMessage(fileHash, signature); }
        catch (e1) { recovered = ethers.verifyMessage(ethers.utils.arrayify(fileHash), signature); }
      } else if (ethers.utils && typeof ethers.utils.verifyMessage === 'function') {
        try { recovered = ethers.utils.verifyMessage(fileHash, signature); }
        catch (e1) { recovered = ethers.utils.verifyMessage(ethers.utils.arrayify(fileHash), signature); }
      } else {
        console.error('[UPLOAD] ethers verifyMessage missing');
        return res.status(500).json({ error: 'server ethers mismatch' });
      }
    } catch (err) {
      console.error('[UPLOAD] signature verify failed', err && (err.stack || err));
      return res.status(403).json({ error: 'signature verification error' });
    }

    if (!recovered || recovered.toLowerCase() !== ownerAddr.toLowerCase()) {
      console.warn('[UPLOAD] signature mismatch', { recovered, ownerAddr });
      return res.status(403).json({ error: 'signature does not match authenticated wallet' });
    }

    // ------------- try ipfsClient.add with multiple shapes -------------
    let addResult = null;
    const attempts = [
      { desc: 'object {path, content}', fn: () => ipfsClient.add({ path: req.file.originalname, content: req.file.buffer }) },
      { desc: 'buffer directly', fn: () => ipfsClient.add(req.file.buffer) },
      { desc: 'Uint8Array', fn: () => ipfsClient.add(Uint8Array.from(req.file.buffer)) },
      { desc: 'stream fallback', fn: () => {
          const { Readable } = require('stream');
          const rs = new Readable();
          rs._read = () => {};
          rs.push(req.file.buffer);
          rs.push(null);
          return ipfsClient.add({ path: req.file.originalname, content: rs });
        }
      }
    ];

    for (const a of attempts) {
      try {
        console.log('[UPLOAD] trying ipfs.add method:', a.desc);
        const r = await a.fn();
        console.log('[UPLOAD] ipfs.add succeeded with:', a.desc, r);
        addResult = r;
        break;
      } catch (e) {
        console.warn('[UPLOAD] ipfs.add failed for', a.desc, e && (e.stack || e.message || e));
      }
    }

    // ------------- fallback to Pinata REST API if ipfsClient.add failed -------------
    if (!addResult) {
      if (!process.env.PINATA_JWT) {
        console.error('[UPLOAD] ipfs add failed and no PINATA_JWT available for fallback');
        return res.status(500).json({ error: 'ipfs add failed', details: 'no PINATA_JWT for fallback' });
      }

      try {
        console.log('[UPLOAD] trying Pinata REST pinFileToIPFS fallback');
        const fd = new FormData();
        fd.append('file', req.file.buffer, { filename: req.file.originalname });

        const pinataResp = await backendAxios.post('https://api.pinata.cloud/pinning/pinFileToIPFS', fd, {
          headers: {
            Authorization: `Bearer ${process.env.PINATA_JWT}`,
            ...fd.getHeaders()
          },
          maxContentLength: Infinity,
          maxBodyLength: Infinity,
        });

        // pinata returns .data.IpfsHash
        const ipfsHash = pinataResp.data && (pinataResp.data.IpfsHash || pinataResp.data.ipfsHash);
        if (!ipfsHash) throw new Error('Pinata did not return IpfsHash: ' + JSON.stringify(pinataResp.data));
        console.log('[UPLOAD] Pinata pin success', ipfsHash);
        addResult = { cid: ipfsHash }; // normalize shape
      } catch (err) {
        console.error('[UPLOAD] Pinata fallback failed:', err && (err.stack || err.message || err));
        return res.status(500).json({ error: 'ipfs add failed', details: String(err && err.message ? err.message : err) });
      }
    }

    // ------------- store metadata and return -------------
    const cid = (addResult && addResult.cid) ? (typeof addResult.cid === 'string' ? addResult.cid : addResult.cid.toString()) : String(addResult);
    const id = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 8);
    const meta = { fileId: id, cid, owner: ownerAddr, originalName: req.file.originalname, fileHash, createdAt: new Date().toISOString() };
    filesMeta.set(id, meta);

    console.log('[UPLOAD] stored metadata', meta);
    return res.json({ fileId: id, cid, originalName: meta.originalName });
  } catch (err) {
    console.error('[UPLOAD] unexpected error', err && (err.stack || err));
    return res.status(500).json({ error: 'upload failed', details: String(err && err.message ? err.message : err) });
  }
});


  // List files (owner-only)
  app.get('/files', requireAuth, (req, res) => {
    try {
      const owner = req.user.address;
      const owned = Array.from(filesMeta.values()).filter(f => f.owner === owner)
        .map(f => ({ fileId: f.fileId, cid: f.cid, originalName: f.originalName, createdAt: f.createdAt }));
      return res.json(owned);
    } catch (err) {
      console.error('list files error', err && (err.stack || err));
      return res.status(500).json({ error: 'list failed' });
    }
  });

  // Download (owner-only) - stream from IPFS
  // Replace your existing /files/:id handler with this block
const https = require('https');
const http = require('http');

app.get('/files/:id', requireAuth, async (req, res) => {
  try {
    const meta = filesMeta.get(req.params.id);
    if (!meta) return res.status(404).json({ error: 'file not found' });
    if (meta.owner !== req.user.address) return res.status(403).json({ error: 'forbidden' });

    const cid = meta.cid;
    if (!cid) return res.status(500).json({ error: 'missing cid in metadata' });

    // Set headers for download
    res.setHeader('Content-Disposition', `attachment; filename="${meta.originalName}"`);
    res.setHeader('Content-Type', 'application/octet-stream');

    // First: try ipfsClient.cat (works if ipfs client can access the CID)
    try {
      console.log('[DOWNLOAD] trying ipfsClient.cat for', cid);
      for await (const chunk of ipfsClient.cat(cid)) {
        if (!res.write(chunk)) {
          await new Promise(resolve => res.once('drain', resolve));
        }
      }
      res.end();
      return;
    } catch (errCat) {
      console.warn('[DOWNLOAD] ipfsClient.cat failed for', cid, errCat && (errCat.stack || errCat.message || errCat));
      // fallthrough to HTTP gateway fallback
    }

    // Fallback: try public gateway (Pinata gateway first, then ipfs.io)
    const gateways = [
      `https://gateway.pinata.cloud/ipfs/${cid}`,
      `https://ipfs.io/ipfs/${cid}`
    ];

    let gatewaySuccess = false;
    for (const url of gateways) {
      try {
        console.log('[DOWNLOAD] trying gateway', url);
        // choose http or https based on URL
        const client = url.startsWith('https://') ? https : http;

        await new Promise((resolve, reject) => {
          const reqStream = client.get(url, (gatewayRes) => {
            if (gatewayRes.statusCode && gatewayRes.statusCode >= 400) {
              reject(new Error('Gateway responded ' + gatewayRes.statusCode));
              return;
            }
            gatewayRes.on('error', reject);
            gatewayRes.pipe(res, { end: true });
            gatewayRes.on('end', () => resolve());
          });
          reqStream.on('error', reject);
        });
        gatewaySuccess = true;
        break;
      } catch (errGw) {
        console.warn('[DOWNLOAD] gateway fetch failed for', url, errGw && (errGw.message || errGw));
        // try next gateway
      }
    }

    if (gatewaySuccess) return;
    return res.status(500).json({ error: 'failed to fetch from IPFS', details: 'all retrieval methods failed' });
  } catch (err) {
    console.error('download error', err && (err.stack || err));
    return res.status(500).json({ error: 'failed to fetch from IPFS', details: String(err && err.message ? err.message : err) });
  }
});


  // Delete metadata
  app.delete('/files/:id', requireAuth, (req, res) => {
    try {
      const meta = filesMeta.get(req.params.id);
      if (!meta) return res.status(404).json({ error: 'file not found' });
      if (meta.owner !== req.user.address) return res.status(403).json({ error: 'forbidden' });
      filesMeta.delete(req.params.id);
      return res.json({ ok: true });
    } catch (err) {
      console.error('delete error', err && (err.stack || err));
      return res.status(500).json({ error: 'delete failed' });
    }
  });

  app.listen(APP_PORT, () => {
    console.log(`Server listening http://localhost:${APP_PORT}`);
    if (!process.env.JWT_SECRET) console.warn('WARNING: using default JWT_SECRET; set JWT_SECRET in .env for production');
  });
}

startServer().catch(err => {
  console.error('Failed to start server:', err && (err.stack || err));
  process.exit(1);
});
