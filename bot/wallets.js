// Creates the two wallets, once. Never overwrites and never prints a secret.
import fs from "node:fs";
import path from "node:path";
import { Keypair } from "@solana/web3.js";
import { ROOT } from "./config.js";

const dir = path.join(ROOT, "keys");
fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
for (const [name, use] of [
  ["launcher", "pays for the launch"],
  ["flywheel", "receives creator fees and burns coins; fund it for gas only"],
]) {
  const file = path.join(dir, `${name}.json`);
  if (!fs.existsSync(file)) {
    fs.writeFileSync(file, JSON.stringify([...Keypair.generate().secretKey]), { mode: 0o600, flag: "wx" });
  }
  const key = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(file, "utf8"))));
  console.log(`${name.padEnd(9)} ${key.publicKey.toBase58()}  (${use})`);
}
console.log("\nBack up the keys folder somewhere offline. Anyone who has these files controls the wallets.");
