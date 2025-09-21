// sign-and-verify.js
const { ethers } = require('ethers');
const fetch = require('node-fetch'); // if you don't have it, use curl approach instead

async function main() {
  const pk = process.argv[2]; // 1st arg: private key (0x...)
  const nonce = process.argv[3]; // 2nd arg: exact nonce string
  if (!pk || !nonce) {
    console.error('Usage: node sign-and-verify.js <privateKey> "<nonceString>"');
    process.exit(1);
  }
  const w = new ethers.Wallet(pk);
  console.log('Address:', w.address);
  const sig = await w.signMessage(nonce);
  console.log('Signature:', sig);

  // optional: send verify request to backend
  const body = { address: w.address, signature: sig };
  const res = await fetch('http://localhost:4000/auth/verify', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  console.log('verify status', res.status);
  console.log('verify body', await res.text());
}

main().catch(console.error);
