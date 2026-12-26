import assert from "node:assert/strict";
import { before, test } from "node:test";
import { NATIVE_MINT, TOKEN_2022_PROGRAM_ID, getAccount, getAssociatedTokenAddressSync, getMint } from "@solana/spl-token";
import { Keypair } from "@solana/web3.js";
import BN from "bn.js";
import { toLamports, toSol } from "../bot/config.js";
import { createInstructions } from "../bot/create.js";
import { buyAndBurn, cycle, pendingFees, readCoin } from "../bot/flywheel.js";
import { OnlinePumpAmmSdk, OnlinePumpSdk, PUMP_AMM_SDK, PUMP_SDK, bondingCurvePda, canonicalPumpPoolPda, getBuyTokenAmountFromSolAmount, getBuyV3TokenAmountFromQuoteAmount } from "../bot/pump.js";
import { send } from "../bot/send.js";
import { LocalChain } from "./chain.js";

const chain = new LocalChain();
const [launcher, flywheel, trader] = [Keypair.generate(), Keypair.generate(), Keypair.generate()];
const mintKey = Keypair.generate();
const mint = mintKey.publicKey;
const fast = { pollMs: 1 };
const settings = {
  mint, minBuyback: toLamports(0.05), maxBuyback: toLamports(1), gasReserve: toLamports(0.02), slippage: 3, priority: 1000,
};
const supply = async () => (await getMint(chain, mint, "confirmed", TOKEN_2022_PROGRAM_ID)).supply;
const held = async (owner) =>
  (await getAccount(chain, getAssociatedTokenAddressSync(mint, owner, true, TOKEN_2022_PROGRAM_ID), "confirmed", TOKEN_2022_PROGRAM_ID)).amount;
const run = (wallet = flywheel, extra = {}) => cycle(chain, wallet, { ...settings, ...extra }, fast);

/** A stranger buys on the curve. v3 leaves fees on the curve; v2 pays the vault directly. */
async function curveBuy(sol, version = 3) {
  const online = new OnlinePumpSdk(chain);
  const [global, feeConfig, s] = [await online.fetchGlobal(), await online.fetchFeeConfig(), await online.fetchBuyState(mint, trader.publicKey, TOKEN_2022_PROGRAM_ID)];
  const quote = { global, feeConfig, mintSupply: s.bondingCurve.tokenTotalSupply, bondingCurve: s.bondingCurve, amount: toLamports(sol) };
  const common = { bondingCurve: s.bondingCurve, associatedUserAccountInfo: s.associatedUserAccountInfo, mint, user: trader.publicKey, quoteAmount: toLamports(sol), slippage: 5, tokenProgram: TOKEN_2022_PROGRAM_ID };
  const instructions = version === 3
    ? await PUMP_SDK.buyExactQuoteInV3Instructions({ ...common, amount: getBuyV3TokenAmountFromQuoteAmount({ ...quote, curveBaseTokenBalance: s.curveBaseTokenBalance }) })
    : await PUMP_SDK.buyV2Instructions({ ...common, global, bondingCurveAccountInfo: s.bondingCurveAccountInfo, amount: getBuyTokenAmountFromSolAmount({ ...quote, quoteMint: NATIVE_MINT }) });
  await send(chain, [trader], instructions, fast);
}

before(async () => {
  chain.fund(launcher.publicKey, 5);
  chain.fund(flywheel.publicKey, 0.03);
  chain.fund(trader.publicKey, 1000);
  chain.fresh(mint, bondingCurvePda(mint), canonicalPumpPoolPda(mint));
});

test("launch creates the coin with every creator fee going to the flywheel", async () => {
  const { instructions, amount } = await createInstructions(chain, {
    mint, launcher: launcher.publicKey, creator: flywheel.publicKey,
    name: "PVE Coin", symbol: "PVE", uri: "https://example.com/metadata.json", devBuy: toLamports(0),
  });
  assert.equal(amount.toString(), "0");
  assert.equal(await send(chain, [launcher, mintKey], instructions, { dryRun: true }), null);
  assert.equal(await chain.getAccountInfo(mint), null, "a rehearsal must not create anything");
  await send(chain, [launcher, mintKey], instructions, fast);

  const m = await getMint(chain, mint, "confirmed", TOKEN_2022_PROGRAM_ID);
  assert.equal(m.supply, 1_000_000_000_000_000n);
  assert.equal(m.mintAuthority, null, "nobody can mint more");
  assert.equal(m.freezeAuthority, null, "nobody can freeze wallets");
  assert.equal((await readCoin(chain, mint)).curve.creator.toBase58(), flywheel.publicKey.toBase58());
});

test("a launch with a team buy also works and fits in one transaction", async () => {
  const other = Keypair.generate();
  chain.fresh(other.publicKey, bondingCurvePda(other.publicKey));
  const { instructions, amount } = await createInstructions(chain, {
    mint: other.publicKey, launcher: launcher.publicKey, creator: flywheel.publicKey,
    name: "PVE Coin", symbol: "PVE", uri: "https://raw.githubusercontent.com/witemoney5-design/pve-coin/main/docs/metadata.json", devBuy: toLamports(0.5),
  });
  await send(chain, [launcher, other], instructions, fast);
  const account = getAssociatedTokenAddressSync(other.publicKey, launcher.publicKey, true, TOKEN_2022_PROGRAM_ID);
  assert.equal((await getAccount(chain, account, "confirmed", TOKEN_2022_PROGRAM_ID)).amount.toString(), amount.toString());
});

test("waits while there is not enough to spend", async () => {
  assert.equal((await run()).status, "waiting");
});

test("curve: fees from both kinds of trade are claimed, spent and burned", async () => {
  await curveBuy(15, 3);
  await curveBuy(15, 2);
  const coin = await readCoin(chain, mint);
  assert.ok(coin.curve.creatorFee.gtn(0), "v3 fees wait on the curve");
  const pending = await pendingFees(chain, flywheel.publicKey, coin);
  console.log(`  creator fee rate on the curve: ${((toSol(pending) / 30) * 100).toFixed(3)}% of volume`);

  const before = await supply();
  const r = await run();
  assert.equal(r.status, "burned");
  assert.equal(before - (await supply()), BigInt(r.burned.toString()), "supply falls by exactly what was bought");
  assert.equal(await held(flywheel.publicKey), 0n, "the flywheel keeps no coins");
  assert.ok((await readCoin(chain, mint)).curve.creatorFee.lt(coin.curve.creatorFee.divn(10)), "the curve was swept");
  assert.ok((await chain.getBalance(flywheel.publicKey)) >= 0.02e9, "gas reserve kept");
  console.log(`  spent ${toSol(r.spent)} SOL, burned ${(Number(r.burned) / 1e6).toLocaleString("en-US")} coins`);
});

test("a single buyback never spends more than the maximum", async () => {
  chain.svm.airdrop(flywheel.publicKey.toBase58(), 1_000_000_000n);
  const r = await run(flywheel, { maxBuyback: toLamports(0.1) });
  assert.equal(r.status, "burned");
  assert.ok(r.spent.lte(toLamports(0.1001)), `spent ${toSol(r.spent)}`);
});

test("refuses to run with a wallet that is not the fee receiver", async () => {
  await assert.rejects(run(trader), /does not receive the coin's creator fees/);
});

test("if someone pumps the price mid-flight, nothing is spent or burned", async () => {
  const before = await supply();
  const balance = await chain.getBalance(flywheel.publicKey);
  chain.beforeSend = async () => { chain.beforeSend = null; await curveBuy(20); };
  const coin = await readCoin(chain, mint);
  await assert.rejects(buyAndBurn(chain, flywheel, mint, coin, toLamports(0.2), 3, fast), /failed/);
  assert.equal(await supply(), before);
  assert.ok(balance - (await chain.getBalance(flywheel.publicKey)) < 20_000, "only the network fee is lost");
});

test("after graduation it carries on through PumpSwap", async () => {
  await curveBuy(100);
  assert.ok((await readCoin(chain, mint)).curve.complete);
  assert.equal((await run()).status, "graduating");

  const global = await new OnlinePumpSdk(chain).fetchGlobal();
  const migrate = await PUMP_SDK.migrateV2Instruction({
    withdrawAuthority: global.withdrawAuthority, mint, user: trader.publicKey,
    baseTokenProgram: TOKEN_2022_PROGRAM_ID, quoteTokenProgram: (await getMint(chain, NATIVE_MINT)) && (await chain.getAccountInfo(NATIVE_MINT)).owner,
  });
  await send(chain, [trader], [migrate], fast);

  const swap = async (v2) => {
    const state = await new OnlinePumpAmmSdk(chain).swapSolanaState(canonicalPumpPoolPda(mint), trader.publicKey);
    await send(chain, [trader], await PUMP_AMM_SDK.buyQuoteInput(state, toLamports(20), 5, { v2 }), fast);
  };
  await swap(true);
  await swap(false);
  const coin = await readCoin(chain, mint);
  assert.ok(coin.pool.creatorFees.gtn(0), "v2 pool trades leave fees in the pool");

  const kept = await held(trader.publicKey);
  const before = await supply();
  const r = await run();
  assert.equal(r.status, "burned");
  assert.equal(r.venue, "PumpSwap");
  assert.equal(before - (await supply()), BigInt(r.burned.toString()));
  assert.equal(await held(flywheel.publicKey), 0n);
  assert.equal(await held(trader.publicKey), kept, "holders are untouched");
  const left = await readCoin(chain, mint);
  assert.ok(left.pool.creatorFees.lt(coin.pool.creatorFees.divn(5)), "the pool was swept");
  console.log(`  spent ${toSol(r.spent)} SOL, burned ${(Number(r.burned) / 1e6).toLocaleString("en-US")} coins`);
});

test("coins already in the flywheel wallet are never burned", async () => {
  const state = await new OnlinePumpAmmSdk(chain).swapSolanaState(canonicalPumpPoolPda(mint), flywheel.publicKey);
  chain.svm.airdrop(flywheel.publicKey.toBase58(), 1_000_000_000n);
  await send(chain, [flywheel], await PUMP_AMM_SDK.buyBaseInput(state, new BN(5_000_000), 5, { v2: true }), fast);
  assert.equal(await held(flywheel.publicKey), 5_000_000n);
  assert.equal((await run()).status, "burned");
  assert.equal(await held(flywheel.publicKey), 5_000_000n);
  assert.ok(chain.maxBytes <= 1232, `largest transaction was ${chain.maxBytes} bytes`);
});
