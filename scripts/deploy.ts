import hardhat from 'hardhat';
import type {} from '@nomicfoundation/hardhat-ethers';

const { ethers } = hardhat as any;

async function main() {
  const FileStorage = await ethers.getContractFactory('FileStorage');
  const fileStorage = await FileStorage.deploy();
  await fileStorage.waitForDeployment();
  console.log('✅ FileStorage deployed to:', await fileStorage.getAddress());
}

main().catch((error) => {
  console.error('❌ Deployment failed:', error);
  process.exitCode = 1;
});
