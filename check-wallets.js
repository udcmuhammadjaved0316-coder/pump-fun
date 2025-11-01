// check-wallet.js
const fs = require('fs');
const bs58 = require('bs58'); // ✅ make sure this package is installed
const { Keypair } = require('@solana/web3.js');

const wallets = JSON.parse(fs.readFileSync('./wallets.json','utf8'));

for (const w of wallets) {
  try {
    // Decode the Phantom private key (base58 string)
    const secretKey = bs58.decode(w.privateKey.trim());
    const keypair = Keypair.fromSecretKey(secretKey);
    console.log(`${w.name} -> ${keypair.publicKey.toBase58()}`);
  } catch (err) {
    console.error(`❌ Invalid private key for ${w.name} - ${err.message}`);
  }
}
// 6p1DWWHdWpbnRZ8F8SWTzSyan8Ae68q6HiWfq9a8UY8q public address