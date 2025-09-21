// debug.cjs  — create at project root (C:\Users\diksh\decentralized-file-dapp\debug.cjs)
require('dotenv').config();
const { ethers } = require('ethers');
const abi = require('./frontend/src/FileStorageABI.json');

const CONTRACT = '0xe1A342C783B2A2EC1738bC2ceB21B2B6C9e0F250'; // update if different
const RPC = process.env.AMOY_RPC_URL || 'https://rpc-amoy.polygon.technology/';
const PRIVATE_KEY = process.env.AMOY_PRIVATE_KEY;

(async () => {
  try {
    console.log('Using RPC:', RPC);
    if (!PRIVATE_KEY) {
      console.error('AMOY_PRIVATE_KEY missing in .env');
      process.exit(1);
    }

    const wallet = new ethers.Wallet(PRIVATE_KEY);
    console.log('Wallet address:', wallet.address);

    const provider = new ethers.JsonRpcProvider(RPC);
    const contract = new ethers.Contract(CONTRACT, abi, provider);

    console.log('\n--- Calling getFilesOf(address) ---');
    let filesOf = null;
    try {
      filesOf = await contract.getFilesOf(wallet.address);
      console.log('getFilesOf result:', JSON.stringify(filesOf, null, 2));
    } catch (e) {
      console.warn('getFilesOf() error:', e.message || e);
    }

    console.log('\n--- Calling getMyFiles() ---');
    let myFiles = null;
    try {
      myFiles = await contract.getMyFiles();
      console.log('getMyFiles result:', JSON.stringify(myFiles, null, 2));
    } catch (e) {
      console.warn('getMyFiles() error:', e.message || e);
    }

    console.log('\n--- Fallback: eth_getLogs for FileUploaded ---');
    try {
      // build iface to parse events
      const iface = new ethers.Interface(abi);
      const topic = iface.getEventTopic('FileUploaded');
      const params = [{ address: CONTRACT, fromBlock: '0x0', toBlock: 'latest', topics: [topic] }];
      const logs = await provider.send('eth_getLogs', params).catch(err => { throw err; });

      console.log('raw logs count:', logs.length || 0);
      const parsed = logs.map(l => {
        try {
          return iface.parseLog({ topics: l.topics, data: l.data });
        } catch (e) {
          return { parseError: (e.message || String(e)), raw: l };
        }
      });
      parsed.slice(0, 50).forEach((p, i) => {
        console.log(`event[${i}]:`, JSON.stringify(p, null, 2));
      });
    } catch (e) {
      console.warn('eth_getLogs / parse error:', e.message || e);
    }

    console.log('\n--- Done ---');
    process.exit(0);
  } catch (err) {
    console.error('FATAL:', err && err.stack ? err.stack : err);
    process.exit(1);
  }
})();
