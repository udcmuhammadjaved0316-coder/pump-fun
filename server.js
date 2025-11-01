const express = require("express");
const fs = require("fs");
const path = require("path");
const { spawn, exec } = require("child_process");

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

let botProcess = null;
let clients = [];

// ✅ Function to send live logs to connected browsers
function broadcast(msg) {
  clients.forEach((res) => res.write(`data: ${msg}\n\n`));
}

// ✅ SSE Endpoint for live log updates
app.get("/logs", (req, res) => {
  res.setHeader("Content-Type", "text/event-stream");
  res.setHeader("Cache-Control", "no-cache");
  res.setHeader("Connection", "keep-alive");
  res.flushHeaders();
  clients.push(res);

  req.on("close", () => {
    clients = clients.filter((c) => c !== res);
  });
});

// ✅ Check bot status
app.get("/status", (req, res) => {
  res.json({ running: !!botProcess });
});

// ✅ Start bot
app.post("/start", (req, res) => {
  if (botProcess) {
    return res.send("⚠️ Bot is already running!");
  }

  const { mint, minbuy, maxbuy, interval, wallets } = req.body;
  if (!mint || !wallets || !wallets.length) {
    return res.status(400).send("❌ Missing mint address or wallets!");
  }

  try {
    fs.writeFileSync("wallets.txt", wallets.join("\n"));
    fs.writeFileSync(
      ".env",
      `TOKEN_MINT=${mint}\nMIN_BUY_SOL=${minbuy}\nMAX_BUY_SOL=${maxbuy}\nINTERVAL_MS=${interval}`
    );
  } catch (err) {
    console.error("Error writing files:", err);
    return res.status(500).send("❌ Error writing configuration files.");
  }

  // ✅ Launch bot
  botProcess = spawn("node", ["pump-bot.js"], {
    cwd: __dirname,
    stdio: ["pipe", "pipe", "pipe"],
  });

  botProcess.stdout.on("data", (d) => broadcast(d.toString()));
  botProcess.stderr.on("data", (d) =>
    broadcast("❌ ERROR: " + d.toString())
  );

  botProcess.on("close", (code) => {
    broadcast(`⚙️ Bot exited with code ${code}\n`);
    botProcess = null;
  });

  botProcess.on("error", (err) => {
    broadcast(`❌ Failed to start bot: ${err.message}\n`);
    botProcess = null;
  });

  res.send("✅ Bot started successfully!");
});

// ✅ Stop bot (cross-platform + reliable)
app.post("/stop", (req, res) => {
  if (!botProcess) return res.send("⚠️ Bot not running.");

  try {
    const pid = botProcess.pid;

    // Windows vs Linux/macOS compatibility
    if (process.platform === "win32") {
      exec(`taskkill /pid ${pid} /T /F`);
    } else {
      process.kill(pid, "SIGTERM");
    }

    broadcast("🛑 Bot stopped.\n");
    botProcess = null;
    res.send("🛑 Bot stopped successfully.");
  } catch (err) {
    console.error("Error stopping bot:", err);
    res.status(500).send("❌ Failed to stop bot.");
  }
});

const PORT = process.env.PORT || 5000;
app.listen(PORT, () =>
  console.log(`🚀 Web panel running on http://localhost:${PORT}`)
);
