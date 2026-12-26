// The flywheel bot. `npm run bot` loops for ever; `npm run bot:once` does one cycle.
import fs from "node:fs";
import path from "node:path";
import { ROOT, botSettings, connect, loadKey, number, toSol } from "./config.js";
import { cycle } from "./flywheel.js";

const once = process.argv.includes("--once");
const settings = botSettings();
const wallet = loadKey("flywheel");
const connection = connect();
const interval = Math.max(30, number("INTERVAL_SECONDS")) * 1000;
const log = (...parts) => console.log(new Date().toISOString(), ...parts);

let stopping = false;
let wake = () => {};
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    stopping = true;
    log("Stopping after the current cycle");
    wake();
  });
}

log(`Flywheel ${wallet.publicKey.toBase58()} for coin ${settings.mint.toBase58()}`);
let failures = 0;
while (!stopping) {
  try {
    const r = await cycle(connection, wallet, settings);
    failures = 0;
    if (r.status === "burned") {
      const coins = Number(r.burned.toString()) / 10 ** r.decimals;
      log(`Claimed ${toSol(r.claimed)} SOL, spent ${toSol(r.spent)} SOL on ${r.venue}, burned ${coins.toLocaleString("en-US")} coins. ${r.signature}`);
      const line = { time: new Date().toISOString(), sol: toSol(r.spent), coins, signature: r.signature };
      fs.appendFileSync(path.join(ROOT, "burns.jsonl"), JSON.stringify(line) + "\n");
    } else if (r.status === "graduating") {
      log("Coin is moving from the bonding curve to PumpSwap; waiting");
    } else {
      log(`Waiting: ${Math.max(0, toSol(r.available)).toFixed(4)} of ${toSol(settings.minBuyback)} SOL ready`);
    }
  } catch (error) {
    failures++;
    log(`Cycle failed (${failures} in a row): ${error.message}`);
    if (once) process.exitCode = 1;
  }
  if (once || stopping) break;
  const wait = failures ? Math.min(interval * 2 ** (failures - 1), 3_600_000) : interval * (0.6 + Math.random() * 0.8);
  await new Promise((resolve) => {
    const timer = setTimeout(resolve, wait);
    wake = () => { clearTimeout(timer); resolve(); };
  });
}
