// pump-bot.js
const fetch = require('cross-fetch');
const { Connection, Keypair, VersionedTransaction } = require('@solana/web3.js');
const bs58 = require('bs58');
const fs = require('fs');
require('dotenv').config();

const RPC_URL = process.env.RPC_URL || 'https://api.mainnet-beta.solana.com';
const connection = new Connection(RPC_URL, 'confirmed');

const MINT = process.env.TOKEN_MINT;
const MIN_BUY_SOL = Number(process.env.MIN_BUY_SOL || '0.005');
const MAX_BUY_SOL = Number(process.env.MAX_BUY_SOL || '0.01');
const SLIPPAGE = Number(process.env.SLIPPAGE_PERCENT || '10'); // percent
const INTERVAL_MS = Number(process.env.INTERVAL_MS || 300000);
const WALLETS_FILE = process.env.WALLETS_FILE || './wallets.txt';

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function loadWallets() {
  if (!fs.existsSync(WALLETS_FILE)) return [];
  const raw = fs.readFileSync(WALLETS_FILE, 'utf8').trim();
  const lines = raw.split('\n').map(l => l.trim()).filter(Boolean);
  return lines.map(pk => ({ privateKey: pk }));
}


function getRandomSolAmount() {
  const randomValue = Math.random() * (MAX_BUY_SOL - MIN_BUY_SOL) + MIN_BUY_SOL;
  return parseFloat(randomValue.toFixed(5)); // 5 decimal precision
}

async function hasEnoughSOL(pubkey, minBalanceNeeded) {
  const balanceLamports = await connection.getBalance(pubkey);
  const solBalance = balanceLamports / 1e9;
  if (solBalance < minBalanceNeeded) {
    console.log(`⚠️ Not enough SOL in wallet (${pubkey.toBase58()})`);
    console.log(`   Have ${solBalance.toFixed(6)} SOL, need at least ${minBalanceNeeded} SOL`);
    return false;
  }
  return true;
}

async function buildLocalTx(publicKey, action, amount, denominatedInSol = true) {
  const body = {
    publicKey,
    action, // "buy" or "sell"
    mint: MINT,
    amount: amount, // if denominatedInSol==true use decimal SOL like 0.01; if false, token amount or "100%"
    denominatedInSol: denominatedInSol ? "true" : "false",
    slippage: SLIPPAGE,
    priorityFee: 0.00001,
    pool: "pump"
  };

  const res = await fetch('https://pumpportal.fun/api/trade-local', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });

  if (!res.ok) {
    const txt = await res.text().catch(() => '<no body>');
    throw new Error(`trade-local failed ${res.status} ${txt}`);
  }

  const arrbuf = await res.arrayBuffer();
  const tx = VersionedTransaction.deserialize(new Uint8Array(arrbuf));
  return tx;
}

async function signAndSendTx(tx, privateKeyBS58) {
  const kp = Keypair.fromSecretKey(bs58.decode(privateKeyBS58));
  tx.sign([kp]);
  const raw = tx.serialize();
  const sig = await connection.sendRawTransaction(raw, { skipPreflight: true });
  await connection.confirmTransaction(sig, 'confirmed');
  return sig;
}

async function runCycleOnce() {
  const wallets = loadWallets();
  if (!wallets.length) {
    console.log('No wallets found in', WALLETS_FILE);
    return;
  }

  for (const w of wallets) {
    try {
      const kp = Keypair.fromSecretKey(bs58.decode(w.privateKey));
      const pub = kp.publicKey.toBase58();
      console.log(`\n=== Wallet: ${w.name || pub} (${pub}) ===`);

      // 🎯 Generate random buy amount for this wallet
      const randomBuyAmount = getRandomSolAmount();
      console.log(`💸 Random buy amount selected: ${randomBuyAmount} SOL`);

      // 💰 Check balance before attempting buy
      const minRequired = randomBuyAmount + 0.0025; // small buffer for tx fee
      if (!(await hasEnoughSOL(kp.publicKey, minRequired))) {
        console.log('⏸ Skipping buy — not enough SOL to cover trade + fees.');
        continue; // move to next wallet
      }

      console.log('Building buy tx via PumpPortal ...');
      const buyTx = await buildLocalTx(pub, 'buy', randomBuyAmount, true);

      console.log('Signing & sending buy tx ...');
      const buySig = await signAndSendTx(buyTx, w.privateKey);
      console.log('✅ Buy sent:', `https://solscan.io/tx/${buySig}`);

      // 2) Wait a bit (buy -> wait -> sell)
      console.log(`⏳ Waiting ${Math.floor(INTERVAL_MS / 1000)}s before sell...`);
      await sleep(INTERVAL_MS);

      // 3) Sell 100% of tokens
      console.log('Building sell tx via PumpPortal ...');
      const sellTx = await buildLocalTx(pub, 'sell', "100%", false);

      console.log('Signing & sending sell tx ...');
      const sellSig = await signAndSendTx(sellTx, w.privateKey);
      console.log('✅ Sell sent:', `https://solscan.io/tx/${sellSig}`);

      // Short delay between wallets
      await sleep(30000);

    } catch (err) {
      console.error('❌ Error for wallet', w.name || '(unknown)', err.message || err);
      console.log('Waiting 60s before next wallet...');
      await sleep(60000);
    }
  }
}

(async function main() {
  console.log('🚀 Pump.fun multi-wallet bot starting...');
  while (true) {
    try {
      await runCycleOnce();
      console.log(`✅ Cycle complete. Waiting 30s before next batch...`);
      await sleep(30000);
    } catch (e) {
      console.error('🔥 Fatal cycle error:', e.message || e);
      await sleep(60000);
    }
  }
})();
