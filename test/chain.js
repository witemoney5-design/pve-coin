// A local Solana VM running pump.fun's real mainnet programs. Any account a
// transaction needs is copied from mainnet once and cached in test/fixtures.
import fs from "node:fs";
import path from "node:path";
import { address, getTransactionDecoder } from "@solana/kit";
import { Connection, PublicKey } from "@solana/web3.js";
import bs58 from "bs58";
import { FailedTransactionMetadata, LiteSVM } from "litesvm";
import { ROOT } from "../bot/config.js";

const dir = path.join(ROOT, "test", "fixtures");
const mainnet = new Connection(process.env.FIXTURE_RPC_URL || "https://api.mainnet-beta.solana.com", "confirmed");
const LOADER = "BPFLoaderUpgradeab1e11111111111111111111111";

async function fromMainnet(key) {
  const file = path.join(dir, `${key}.json`);
  if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, "utf8"));
  const info = await mainnet.getAccountInfo(new PublicKey(key));
  let saved = info && { owner: info.owner.toBase58(), lamports: info.lamports, executable: info.executable, data: info.data.toString("base64") };
  if (info?.executable && saved.owner === LOADER) {
    const program = await mainnet.getAccountInfo(new PublicKey(info.data.subarray(4, 36)));
    saved = { program: program.data.subarray(45).toString("base64") };
  }
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, JSON.stringify(saved));
  return saved;
}

export class LocalChain {
  constructor() {
    this.svm = new LiteSVM();
    this.known = new Set();
    this.results = new Map();
    this.height = 1;
    const clock = this.svm.getClock();
    clock.unixTimestamp = BigInt(Math.floor(Date.now() / 1000));
    this.svm.setClock(clock);
  }
  async load(keys) {
    for (const key of keys) {
      if (this.known.has(key)) continue;
      this.known.add(key);
      if (this.svm.getAccount(address(key)).exists) continue;
      const saved = await fromMainnet(key);
      if (saved?.program) this.svm.addProgram(address(key), Buffer.from(saved.program, "base64"));
      else if (saved && !saved.executable) {
        const data = Buffer.from(saved.data, "base64");
        this.svm.setAccount({
          address: address(key), data: new Uint8Array(data), executable: false,
          lamports: BigInt(saved.lamports), programAddress: address(saved.owner), space: BigInt(data.length),
        });
      }
    }
  }
  /** Marks brand-new addresses as absent, so they are never looked up on mainnet. */
  fresh(...keys) { for (const key of keys) this.known.add(key.toBase58()); }
  fund(key, sol) { this.fresh(key); this.svm.airdrop(address(key.toBase58()), BigInt(Math.round(sol * 1e9))); }

  // --- the parts of web3.js Connection that the bot and the SDKs use ---
  rpcEndpoint = "local";
  commitment = "confirmed";
  async getAccountInfo(key) {
    const id = key.toBase58();
    await this.load([id]);
    const a = this.svm.getAccount(address(id));
    if (!a.exists || a.lamports === 0n) return null;
    return { data: Buffer.from(a.data), owner: new PublicKey(a.programAddress), lamports: Number(a.lamports), executable: a.executable, rentEpoch: 0 };
  }
  async getMultipleAccountsInfo(keys) {
    const out = [];
    for (const key of keys) out.push(await this.getAccountInfo(key));
    return out;
  }
  async getBalance(key) { return Number(this.svm.getBalance(address(key.toBase58())) ?? 0n); }
  async getMinimumBalanceForRentExemption(size) { return Number(this.svm.minimumBalanceForRentExemption(BigInt(size))); }
  async getEpochInfo() { return { epoch: 0, slotIndex: 0, slotsInEpoch: 432000, absoluteSlot: 1 }; }
  async getLatestBlockhash() { return { blockhash: this.svm.latestBlockhash(), lastValidBlockHeight: this.height + 150 }; }
  async getBlockHeight() { return this.height; }
  async simulateTransaction(tx) {
    await this.load(tx.message.staticAccountKeys.map(String));
    const r = this.svm.simulateTransaction(getTransactionDecoder().decode(tx.serialize()));
    const failed = r instanceof FailedTransactionMetadata;
    const meta = r.meta();
    return { value: { err: failed ? String(r.err()) : null, logs: meta.logs(), unitsConsumed: Number(meta.computeUnitsConsumed()) } };
  }
  async sendRawTransaction(raw) {
    const signature = bs58.encode(raw.subarray(1, 65));
    if (this.results.has(signature)) return signature;
    if (this.beforeSend) await this.beforeSend();
    const r = this.svm.sendTransaction(getTransactionDecoder().decode(raw));
    this.results.set(signature, r instanceof FailedTransactionMetadata ? String(r.err()) : null);
    this.svm.expireBlockhash();
    this.height++;
    this.maxBytes = Math.max(this.maxBytes ?? 0, raw.length);
    return signature;
  }
  async getSignatureStatuses(signatures) {
    return { value: signatures.map((s) => (this.results.has(s) ? { err: this.results.get(s), confirmationStatus: "confirmed" } : null)) };
  }
}
