// Creates the coin. Rehearses only, unless run with --live.
import fs from "node:fs";
import path from "node:path";
import { Keypair } from "@solana/web3.js";
import { ROOT, connect, loadKey, number, text, toLamports, toSol } from "./config.js";
import { createInstructions } from "./create.js";
import { send } from "./send.js";

const live = process.argv.includes("--live");
if (process.env.MINT) throw new Error("MINT is already set in .env, so this coin has been launched. Clear it to launch another.");

const connection = connect();
const launcher = loadKey("launcher");
const flywheel = loadKey("flywheel");
const uri = text("METADATA_URI");
const devBuy = number("DEV_BUY_SOL");

const res = await fetch(uri, { signal: AbortSignal.timeout(15_000) });
if (!res.ok) throw new Error(`METADATA_URI answered ${res.status}. It cannot be changed after launch, so fix it first.`);
const meta = await res.json();
if (!meta.image) throw new Error("The metadata has no image");

const isMainnet = (await connection.getGenesisHash()) === "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
const mint = Keypair.generate();
const { instructions } = await createInstructions(connection, {
  mint: mint.publicKey, launcher: launcher.publicKey, creator: flywheel.publicKey,
  name: text("COIN_NAME"), symbol: text("COIN_SYMBOL"), uri, devBuy: toLamports(devBuy),
});

console.log(`Network     ${isMainnet ? "MAINNET - real money" : "test network"}
Coin        ${text("COIN_NAME")} (${text("COIN_SYMBOL")})
Image       ${meta.image}
Launcher    ${launcher.publicKey.toBase58()}  ${toSol(await connection.getBalance(launcher.publicKey))} SOL
Fees go to  ${flywheel.publicKey.toBase58()}
Team buy    ${devBuy} SOL`);

// Saved first, so the address is not lost if the connection drops mid-launch.
if (live) {
  fs.writeFileSync(path.join(ROOT, "keys", `mint-${mint.publicKey.toBase58()}.json`), JSON.stringify([...mint.secretKey]), { mode: 0o600 });
}
const signature = await send(connection, [launcher, mint], instructions, { priority: number("PRIORITY_MICROLAMPORTS"), dryRun: !live });
if (!live) {
  console.log("\nRehearsal passed, nothing was sent. To launch: npm run launch -- --live");
} else {
  console.log(`\nLaunched: ${mint.publicKey.toBase58()}\nTransaction: ${signature}`);
  const envFile = path.join(ROOT, ".env");
  const env = fs.existsSync(envFile) ? fs.readFileSync(envFile, "utf8") : "";
  const line = `MINT=${mint.publicKey.toBase58()}`;
  fs.writeFileSync(envFile, /^MINT=.*$/m.test(env) ? env.replace(/^MINT=.*$/m, line) : `${env}\n${line}\n`);
  console.log("Saved as MINT in .env. Put it in docs/config.js too, then start the bot.");
}
