import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey } from "@solana/web3.js";
import BN from "bn.js";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// Show people the message, not a stack trace. DEBUG=1 brings the trace back.
process.on("uncaughtException", (error) => {
  console.error(process.env.DEBUG ? error : `\nProblem: ${error.message}`);
  process.exit(1);
});

const envFile = path.join(ROOT, ".env");
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);

const DEFAULTS = {
  RPC_URL: "https://api.devnet.solana.com",
  DEV_BUY_SOL: "0",
  MIN_BUYBACK_SOL: "0.05",
  MAX_BUYBACK_SOL: "1",
  GAS_RESERVE_SOL: "0.02",
  SLIPPAGE_PERCENT: "3",
  INTERVAL_SECONDS: "300",
  PRIORITY_MICROLAMPORTS: "50000",
};

export function text(name) {
  const value = process.env[name] || DEFAULTS[name];
  if (!value) throw new Error(`${name} is not set. Add it to .env`);
  return value;
}

export function number(name) {
  const value = Number(text(name));
  if (!Number.isFinite(value) || value < 0) throw new Error(`${name} must be a number, 0 or more`);
  return value;
}

export const toLamports = (sol) => new BN(Math.round(sol * LAMPORTS_PER_SOL));
export const toSol = (lamports) => Number(lamports.toString()) / LAMPORTS_PER_SOL;

export function botSettings() {
  const s = {
    mint: new PublicKey(text("MINT")),
    minBuyback: toLamports(number("MIN_BUYBACK_SOL")),
    maxBuyback: toLamports(number("MAX_BUYBACK_SOL")),
    gasReserve: toLamports(number("GAS_RESERVE_SOL")),
    slippage: number("SLIPPAGE_PERCENT"),
    priority: number("PRIORITY_MICROLAMPORTS"),
  };
  if (s.gasReserve.lt(toLamports(0.01))) throw new Error("GAS_RESERVE_SOL must be at least 0.01");
  if (s.minBuyback.lt(toLamports(0.001))) throw new Error("MIN_BUYBACK_SOL must be at least 0.001");
  if (s.maxBuyback.lt(s.minBuyback)) throw new Error("MAX_BUYBACK_SOL must not be below MIN_BUYBACK_SOL");
  if (s.slippage > 20) throw new Error("SLIPPAGE_PERCENT above 20 invites sandwich attacks");
  return s;
}

export const connect = () => new Connection(text("RPC_URL"), "confirmed");

/** Reads keys/<name>.json, or the <NAME>_KEY environment variable on a server. */
export function loadKey(name) {
  const file = path.join(ROOT, "keys", `${name}.json`);
  const raw = process.env[`${name.toUpperCase()}_KEY`] || (fs.existsSync(file) && fs.readFileSync(file, "utf8"));
  if (!raw) throw new Error(`No ${name} wallet found. Run: npm run wallets`);
  let bytes;
  try {
    bytes = Uint8Array.from(JSON.parse(raw));
  } catch {
    throw new Error(`The ${name} key is not a JSON array of numbers`); // never echo the key itself
  }
  return Keypair.fromSecretKey(bytes);
}
