// pump-bot-core.js
const fetch = require('cross-fetch');
const { Connection, Keypair, VersionedTransaction } = require('@solana/web3.js');
const bs58 = require('bs58');
const fs = require('fs');

let running = false;
let cycleHandle = null;

function sleep(ms){ return new Promise(r=>setTimeout(r, ms)); }

function loadWallets(path='./wallets.json'){
  if(!fs.existsSync(path)) return [];
  return JSON.parse(fs.readFileSync(path,'utf8'));
}

async function hasEnoughSOL(connection, pubkey, minBalanceNeeded) {
  const balanceLamports = await connection.getBalance(pubkey);
  const solBalance = balanceLamports / 1e9;
  return solBalance >= minBalanceNeeded;
}

function getRandomSolAmount(min,max){
  const v = Math.random()*(max-min)+min;
  return parseFloat(v.toFixed(5));
}

async function buildLocalTx(publicKey, action, amount, MINT, SLIPPAGE){
  const body = {
    publicKey,
    action,
    mint: MINT,
    amount,
    denominatedInSol: action === 'buy' ? "true" : "false",
    slippage: SLIPPAGE,
    priorityFee: 0.00001,
    pool: "pump"
  };
  const res = await fetch('https://pumpportal.fun/api/trade-local', {
    method:'POST', headers:{'Content-Type':'application/json'}, body: JSON.stringify(body)
  });
  if(!res.ok){
    const txt = await res.text().catch(()=>'<no body>');
    throw new Error(`trade-local failed ${res.status} ${txt}`);
  }
  const arrbuf = await res.arrayBuffer();
  return VersionedTransaction.deserialize(new Uint8Array(arrbuf));
}

async function signAndSendTx(connection, tx, privateKeyBS58){
  const kp = Keypair.fromSecretKey(bs58.decode(privateKeyBS58));
  tx.sign([kp]);
  const raw = tx.serialize();
  const sig = await connection.sendRawTransaction(raw, { skipPreflight: true });
  await connection.confirmTransaction(sig, 'confirmed');
  return sig;
}

async function runCycleOnce(cfg){
  const { RPC_URL, MINT, MIN_BUY_SOL, MAX_BUY_SOL, SLIPPAGE, INTERVAL_MS, WALLETS_FILE, logPath } = cfg;
  const connection = new Connection(RPC_URL, 'confirmed');

  const wallets = loadWallets(WALLETS_FILE);
  if(!wallets.length){ log('No wallets found in '+WALLETS_FILE, logPath); return; }

  for(const w of wallets){
    if(!running) return; // stop requested
    try{
      const kp = Keypair.fromSecretKey(bs58.decode(w.privateKey));
      const pub = kp.publicKey.toBase58();
      log(`=== Wallet: ${w.name || pub} (${pub}) ===`, logPath);

      const randomBuyAmount = getRandomSolAmount(MIN_BUY_SOL, MAX_BUY_SOL);
      log(`Selected buy amount: ${randomBuyAmount} SOL`, logPath);

      const minRequired = randomBuyAmount + 0.0025;
      if (!(await hasEnoughSOL(connection, kp.publicKey, minRequired))) {
        log(`Not enough balance for ${pub}`, logPath);
        continue;
      }

      log('Building buy tx...', logPath);
      const buyTx = await buildLocalTx(pub, 'buy', randomBuyAmount, MINT, SLIPPAGE);
      log('Signing & sending buy tx...', logPath);
      const buySig = await signAndSendTx(connection, buyTx, w.privateKey);
      log('Buy sent: https://solscan.io/tx/' + buySig, logPath);

      log(`Waiting ${Math.floor(INTERVAL_MS/1000)}s before sell...`, logPath);
      await sleep(INTERVAL_MS);

      log('Building sell tx...', logPath);
      const sellTx = await buildLocalTx(pub, 'sell', "100%", MINT, SLIPPAGE);
      const sellSig = await signAndSendTx(connection, sellTx, w.privateKey);
      log('Sell sent: https://solscan.io/tx/' + sellSig, logPath);

      await sleep(30000);
    }catch(err){
      log('Error for wallet '+(w.name||'unknown')+': '+(err.message||err), logPath);
      await sleep(60000);
    }
  }
}

function log(msg, path='./bot.log'){
  const line = `[${new Date().toISOString()}] ${msg}\n`;
  fs.appendFileSync(path, line);
  console.log(msg);
}

async function start(config){
  if(running) return;
  running = true;
  const cfg = Object.assign({
    RPC_URL:'https://api.mainnet-beta.solana.com',
    MINT:'',
    MIN_BUY_SOL:0.005,
    MAX_BUY_SOL:0.01,
    SLIPPAGE:10,
    INTERVAL_MS:300000,
    WALLETS_FILE:'./wallets.json',
    logPath:'./bot.log'
  }, config);

  log('Bot started', cfg.logPath);

  // loop cycles until stopped
  while(running){
    try{
      await runCycleOnce(cfg);
      if(!running) break;
      await new Promise(r=>setTimeout(r, 30000)); // short wait between cycles
    }catch(e){
      log('Fatal cycle error: '+(e.message||e), cfg.logPath);
      await new Promise(r=>setTimeout(r, 60000));
    }
  }
  log('Bot stopped', cfg.logPath);
}

function stop(){
  running = false;
}

module.exports = { start, stop, isRunning: ()=> running };
