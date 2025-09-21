// src/App.jsx
import React, { useState, useEffect } from 'react';
import axios from 'axios';
import { ethers } from 'ethers';

// IMPORTANT: Buffer polyfill MUST be only in src/main.jsx (top) as:
// import { Buffer } from 'buffer'; window.Buffer = Buffer;

const API_BASE = import.meta.env.VITE_API_BASE || 'http://localhost:4000'; // adjust if your backend runs elsewhere

/* ----------------- Utility helpers ----------------- */

function abToHex(buf) {
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
}
function hexToAb(hex) {
  if (hex.startsWith('0x')) hex = hex.slice(2);
  const len = hex.length / 2;
  const out = new Uint8Array(len);
  for (let i = 0; i < len; i++) out[i] = parseInt(hex.substr(i * 2, 2), 16);
  return out.buffer;
}
async function sha256Hex(ab) {
  const h = await crypto.subtle.digest('SHA-256', ab);
  return '0x' + abToHex(h);
}

/* Derive AES key from a signature (HKDF over signature raw bytes) */
async function deriveKeyFromSignature(signatureHex) {
  // signatureHex: '0x...' string
  const raw = hexToAb(signatureHex);
  const ikm = await crypto.subtle.importKey('raw', raw, 'HKDF', false, ['deriveKey']);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const derived = await crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt, info: new TextEncoder().encode('file-encryption-v1') },
    ikm,
    { name: 'AES-GCM', length: 256 },
    true,
    ['encrypt', 'decrypt']
  );
  const rawKey = await crypto.subtle.exportKey('raw', derived);
  return { key: derived, rawKeyHex: '0x' + abToHex(rawKey), saltHex: '0x' + abToHex(salt) };
}
async function importRawKeyHex(rawHex) {
  const raw = hexToAb(rawHex);
  return crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, true, ['encrypt', 'decrypt']);
}
async function encryptBufferAESGCM(aesKey, arrayBuffer) {
  const iv = crypto.getRandomValues(new Uint8Array(12)); // 96-bit IV
  const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aesKey, arrayBuffer);
  return { ciphertext, iv: iv.buffer };
}
async function decryptBufferAESGCM(aesKey, ciphertextBuffer, ivBuffer) {
  return crypto.subtle.decrypt({ name: 'AES-GCM', iv: new Uint8Array(ivBuffer) }, aesKey, ciphertextBuffer);
}

/* Axios auth helper */
function setAuthToken(tok) {
  if (tok) axios.defaults.headers.common['Authorization'] = `Bearer ${tok}`;
  else delete axios.defaults.headers.common['Authorization'];
}

/* ----------------- React component ----------------- */

export default function App() {
  const [address, setAddress] = useState(null);
  const [status, setStatus] = useState('');
  const [files, setFiles] = useState([]);
  const [rawKeyHex, setRawKeyHex] = useState(localStorage.getItem('file_raw_key_hex') || null);
  const [ivStore, setIvStore] = useState(() => {
    try { return JSON.parse(localStorage.getItem('file_iv_store') || '{}'); } catch { return {}; }
  });

  // Initialize axios auth header if token exists
  useEffect(() => {
    const saved = localStorage.getItem('jwt');
    if (saved) {
      setAuthToken(saved);
    }
  }, []);

  // Fetch files when token present
  useEffect(() => {
    if (localStorage.getItem('jwt')) fetchFiles();
  }, []);

  /* ---------- wallet connect & login flow ---------- */
  async function connect() {
    try {
      if (!window.ethereum) return alert('Please install MetaMask / wallet extension.');

      let provider, signer, addr;
      if (ethers && ethers.providers && typeof ethers.providers.Web3Provider === 'function') {
        provider = new ethers.providers.Web3Provider(window.ethereum);
        await provider.send('eth_requestAccounts', []);
        signer = provider.getSigner();
        addr = await signer.getAddress();
      } else if (ethers && typeof ethers.BrowserProvider === 'function') {
        provider = new ethers.BrowserProvider(window.ethereum);
        try { await provider.send('eth_requestAccounts', []); } catch(e) {}
        signer = await provider.getSigner();
        addr = await signer.getAddress();
      } else {
        alert('Unsupported ethers version in browser.');
        return;
      }

      setAddress(addr);
      setStatus('Requesting nonce...');
      const nonceResp = await axios.post(`${API_BASE}/auth/nonce`, { address: addr });
      const nonce = nonceResp.data && nonceResp.data.nonce;
      if (!nonce) return setStatus('No nonce from server');

      setStatus('Signing nonce...');
      const signature = await signer.signMessage(nonce);

      setStatus('Verifying on server...');
      const verifyResp = await axios.post(`${API_BASE}/auth/verify`, { address: addr, signature });
      const jwt = verifyResp.data && verifyResp.data.token;
      if (!jwt) throw new Error('No JWT returned');
      localStorage.setItem('jwt', jwt);
      setAuthToken(jwt);
      setStatus('Logged in (JWT saved)');

      // derive encryption key by signing a stable message
      setStatus('Deriving encryption key...');
      const derivationMessage = 'Generate file encryption key for this app';
      const keySig = await signer.signMessage(derivationMessage);
      const { rawKeyHex: rk } = await deriveKeyFromSignature(keySig);
      localStorage.setItem('file_raw_key_hex', rk);
      setRawKeyHex(rk);
      setStatus('Encryption key derived and stored locally');

      await fetchFiles();
    } catch (err) {
      console.error('connect error', err);
      setStatus('Connect failed: ' + (err?.response?.data?.error || err?.message || String(err)));
    }
  }

  /* ---------- fetch files ---------- */
  async function fetchFiles() {
    try {
      const tok = localStorage.getItem('jwt');
      if (!tok) {
        setFiles([]);
        setStatus('Not logged in');
        return;
      }
      setAuthToken(tok);
      const res = await axios.get(`${API_BASE}/files`);
      setFiles(res.data || []);
      setStatus('Files fetched');
    } catch (err) {
      console.error('fetchFiles', err);
      setStatus('Fetch files failed: ' + (err?.response?.data?.error || err?.message));
      if (err?.response?.status === 401) {
        // token invalid/expired
        setStatus('Unauthorized - please login again');
      }
    }
  }

  /* ---------- upload file (encrypt client-side) ---------- */
  async function uploadFile(evt) {
    try {
      const file = evt.target.files?.[0];
      if (!file) return;
      const tok = localStorage.getItem('jwt');
      if (!tok) return alert('Please log in first');

      setStatus('Reading file...');
      const ab = await file.arrayBuffer();
      if (!rawKeyHex) return alert('Encryption key missing. Please log in to derive key.');

      const aesKey = await importRawKeyHex(rawKeyHex);
      setStatus('Encrypting file...');
      const { ciphertext, iv } = await encryptBufferAESGCM(aesKey, ab);

      setStatus('Hashing ciphertext...');
      const hashHex = await sha256Hex(ciphertext); // '0x...'

      // choose signer (v5 or v6)
      let signer;
      if (ethers && ethers.providers && typeof ethers.providers.Web3Provider === 'function') {
        const prov = new ethers.providers.Web3Provider(window.ethereum);
        signer = prov.getSigner();
      } else if (ethers && typeof ethers.BrowserProvider === 'function') {
        const prov = new ethers.BrowserProvider(window.ethereum);
        signer = await prov.getSigner();
      } else {
        throw new Error('No wallet provider available for signing.');
      }

      // SIGN THE HEX STRING (most compatible with server verify)
      setStatus('Signing ciphertext hash...');
      const sigOfHash = await signer.signMessage(hashHex);

      // Debug logs (helpful while testing)
      console.log('[CLIENT DEBUG] address state:', address);
      try { console.log('[CLIENT DEBUG] signer address:', await signer.getAddress()); } catch {}
      console.log('[CLIENT DEBUG] fileHash:', hashHex);
      console.log('[CLIENT DEBUG] signature:', sigOfHash);

      // prepare form data; DO NOT set Content-Type manually
      const fd = new FormData();
      fd.append('file', new Blob([ciphertext]), file.name + '.enc');
      fd.append('fileHash', hashHex);
      fd.append('signature', sigOfHash);

      setAuthToken(tok); // ensure axios header set
      setStatus('Uploading encrypted file...');
      const res = await axios.post(`${API_BASE}/files`, fd); // browser sets boundary
      setStatus('Upload complete');

      // store IV for this fileId so we can decrypt later
      const fileId = res.data?.fileId;
      if (fileId) {
        const ivHex = '0x' + abToHex(iv);
        const next = { ...ivStore, [fileId]: ivHex };
        setIvStore(next);
        localStorage.setItem('file_iv_store', JSON.stringify(next));
      }

      await fetchFiles();
    } catch (err) {
      console.error('uploadFile error', err);
      const body = err?.response?.data;
      setStatus('Upload failed: ' + (body?.error || err?.message));
      alert('Upload failed: ' + (body?.error || err?.message) + (body?.details ? '\nDetails: '+body.details : ''));
    }
  }

  /* ---------- download & decrypt ---------- */
  async function downloadFile(fileId, originalName) {
    try {
      setStatus('Downloading encrypted file...');
      const tok = localStorage.getItem('jwt');
      if (!tok) return alert('Login first');

      const resp = await fetch(`${API_BASE}/files/${fileId}`, {
        method: 'GET',
        headers: { Authorization: 'Bearer ' + tok }
      });
      if (!resp.ok) {
        const txt = await resp.text().catch(()=>null);
        setStatus('Download failed: ' + resp.status);
        console.error('download failed body', txt);
        return;
      }
      const blob = await resp.blob();
      const ciphertextAb = await blob.arrayBuffer();

      const ivHex = ivStore[fileId];
      if (!ivHex) return alert('Missing IV for this file (cannot decrypt).');

      if (!rawKeyHex) return alert('Missing encryption key. Log in to derive key.');
      const aesKey = await importRawKeyHex(rawKeyHex);
      setStatus('Decrypting...');
      const plainAb = await decryptBufferAESGCM(aesKey, ciphertextAb, hexToAb(ivHex));

      // trigger download
      const outName = originalName.endsWith('.enc') ? originalName.slice(0, -4) : originalName;
      const outBlob = new Blob([plainAb]);
      const url = URL.createObjectURL(outBlob);
      const a = document.createElement('a');
      a.href = url;
      a.download = outName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);

      setStatus('Download + decrypt finished');
    } catch (err) {
      console.error('download error', err);
      setStatus('Download/decrypt failed: ' + (err?.message || String(err)));
    }
  }

  function logout() {
    localStorage.removeItem('jwt');
    setAuthToken(null);
    setStatus('Logged out');
    setAddress(null);
    setFiles([]);
  }

  /* ----------------- UI ----------------- */
  return (
    <div style={{ padding: 20, fontFamily: 'Inter, Arial, sans-serif' }}>
      <h2>Decentralized File DApp (client-side encryption)</h2>

      {!address ? (
        <div>
          <button onClick={connect}>Connect MetaMask & Login</button>
          <div style={{ marginTop: 8 }}><small>Connect to derive encryption key & get JWT from backend.</small></div>
        </div>
      ) : (
        <div>
          <div>Connected: {address}</div>
          <button onClick={logout} style={{ marginTop: 8 }}>Logout</button>
        </div>
      )}

      <div style={{ marginTop: 18 }}>
        <input type="file" onChange={uploadFile} />
        <div style={{ marginTop: 6 }}><small>Files are encrypted in-browser (AES-GCM) before upload.</small></div>
      </div>

      <div style={{ marginTop: 22 }}>
        <h4>Your files</h4>
        <button onClick={() => fetchFiles()}>Refresh</button>
        <div style={{ marginTop: 10 }}>
          {files.length === 0 ? <div>No files yet</div> : (
            <ul>
              {files.map(f => (
                <li key={f.fileId} style={{ marginTop: 8 }}>
                  {f.originalName} — <button onClick={() => downloadFile(f.fileId, f.originalName)}>Download & Decrypt</button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>

      <div style={{ marginTop: 18 }}>
        <small>Status: {status}</small>
      </div>
    </div>
  );
}
