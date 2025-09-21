// scripts/sendCid.cjs
// Usage: node scripts/sendCid.cjs QmYourCidHere

require('dotenv').config();
const { ethers } = require('ethers');
const fs = require('fs');

const ABI = JSON.parse(fs.readFileSync('frontend/src/FileStorageABI.json', 'utf8'));
const CONTRACT = process.env.CONTRACT_ADDRESS || '0xe1A342C783B2A2EC1738bC2ceB21B2B6C9e0F250';
const RPC = process.env.AMOY_RPC_URL || 'https://rpc-amoy.polygon.technology/';
const PK = process.env.AMOY_PRIVATE_KEY;

if (!PK) {
  console.error('AMOY_PRIVATE_KEY missing in .env');
  process.exit(1);
}
const cid = process.argv[2];
if (!cid) {
  console.error('Provide CID as argument: node scripts/sendCid.cjs Qm...');
  process.exit(1);
}

async function main() {
  const provider = new ethers.JsonRpcProvider(RPC);
  const wallet = new ethers.Wallet(PK, provider);

  console.log('Using RPC:', RPC);
  console.log('Wallet:', wallet.address);

  const chainId = await provider.getNetwork().then(n => n.chainId).catch(()=>null);
  console.log('ChainId (provider):', chainId);

  const bal = await provider.getBalance(wallet.address);
  console.log('Balance (MATIC):', ethers.formatEther(bal));

  const contract = new ethers.Contract(CONTRACT, ABI, wallet);

  try {
    console.log('Calling addFile(', cid, ') ...');
    // set a safe gasLimit if provider supports estimation
    let tx;
    try {
      const estimated = await contract.estimateGas?.addFile(cid).catch(()=>null);
      if (estimated) {
        const gasLimit = estimated.mul(12).div(10); // +20% buffer
        tx = await contract.addFile(cid, { gasLimit });
      } else {
        tx = await contract.addFile(cid);
      }
    } catch (e) {
      // fallback: send with a fixed gasLimit
      console.warn('estimateGas failed, fallback to fixed gasLimit', e?.message || e);
      tx = await contract.addFile(cid, { gasLimit: 300_000 });
    }

    console.log('Tx hash:', tx.hash);
    console.log('Waiting for confirmation...');
    const receipt = await tx.wait();
    console.log('Tx confirmed in block', receipt.blockNumber);
    console.log('Receipt:', receipt);
  } catch (err) {
    console.error('Transaction failed:', err);
  }
}

main().catch(e=>{ console.error(e); process.exit(1); });
