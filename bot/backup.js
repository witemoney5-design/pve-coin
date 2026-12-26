// Shows one private key, in the format phone wallets such as Phantom import.
import readline from "node:readline/promises";
import { createRequire } from "node:module";
import { loadKey } from "./config.js";

const bs58 = createRequire(import.meta.url)("bs58");
const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
const name = (await rl.question("Which wallet, launcher or flywheel? ")).trim().toLowerCase();
if (name !== "launcher" && name !== "flywheel") {
  console.log("Type launcher or flywheel.");
} else {
  console.log("\nThe next screen shows a private key. Anyone who sees it can take everything in the wallet.\nSave it in a password manager. Never paste it into a chat, a form or a website.");
  if ((await rl.question("Type SHOW to continue: ")).trim() === "SHOW") {
    console.log(`\n${(bs58.default ?? bs58).encode(loadKey(name).secretKey)}\n`);
    await rl.question("Press Enter to clear the screen. ");
    console.log("\x1b[2J\x1b[3J\x1b[H");
  }
}
rl.close();
