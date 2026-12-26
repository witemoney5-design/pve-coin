import { NATIVE_MINT, TOKEN_PROGRAM_ID, createBurnCheckedInstruction, getAssociatedTokenAddressSync, getMint } from "@solana/spl-token";
import {
  OnlinePumpSdk, PUMP_SDK, bondingCurvePda, canonicalPumpPoolPda,
  getBuyV3QuoteAmountFromTokenAmount, getBuyV3TokenAmountFromQuoteAmount,
} from "./pump.js";
import { OnlinePumpAmmSdk, PUMP_AMM_SDK, buyQuoteInput } from "./pump.js";
import BN from "bn.js";
import { send } from "./send.js";

// Rent for the wallet's coin account plus the temporary wrapped-SOL account.
const RENT_HEADROOM = new BN(5_000_000);
const same = (a, b) => a.toBase58() === b.toBase58();

/** Where the coin trades right now: its bonding curve, or PumpSwap once it has graduated. */
export async function readCoin(connection, mint) {
  const poolKey = canonicalPumpPoolPda(mint);
  const [curveInfo, poolInfo, mintInfo] = await connection.getMultipleAccountsInfo([bondingCurvePda(mint), poolKey, mint]);
  if (!curveInfo || !mintInfo) throw new Error(`${mint.toBase58()} is not a pump.fun coin on this network`);
  return {
    poolKey,
    curve: PUMP_SDK.decodeBondingCurve(curveInfo),
    pool: poolInfo ? PUMP_AMM_SDK.decodePool(poolInfo) : null,
    tokenProgram: mintInfo.owner,
  };
}

/** Step 1: move waiting creator fees into the flywheel wallet, as SOL. */
export async function claimFees(connection, wallet, coin, mint, opts) {
  const me = wallet.publicKey;
  const base = { payer: me, mint, quoteMint: NATIVE_MINT };
  const instructions = [await PUMP_SDK.sweepCreatorFeeInstruction({ ...base, creator: me })];
  if (coin.pool) instructions.push(await PUMP_SDK.sweepPoolCreatorFeeInstruction({ ...base, coinCreator: me }));

  const before = await connection.getBalance(me, "confirmed");
  await send(connection, [wallet], instructions, opts);
  // Built after the sweep so the SDK sees the AMM fee vault the sweep may have created.
  const collect = await new OnlinePumpSdk(connection).collectCoinCreatorFeeV2Instructions(me, NATIVE_MINT, TOKEN_PROGRAM_ID, me);
  await send(connection, [wallet], collect, opts);
  return new BN((await connection.getBalance(me, "confirmed")) - before);
}

/** Creator fees waiting anywhere: on the curve, in the pool, and in both vaults. */
export async function pendingFees(connection, creator, coin) {
  const vaults = await new OnlinePumpSdk(connection).getCreatorVaultBalanceBothPrograms(creator);
  return vaults.add(coin.curve.creatorFee).add(coin.pool?.creatorFees ?? new BN(0));
}

/** Quotes a buy that costs at most `budget` including slippage. */
async function buyInstructions(connection, wallet, mint, coin, budget, slippage) {
  const me = wallet.publicKey;
  const quote = budget.muln(1000).divn(1000 + Math.ceil(slippage * 10));

  if (coin.pool) {
    const amm = new OnlinePumpAmmSdk(connection);
    const state = await amm.swapSolanaState(coin.poolKey, me);
    const { pool, poolBaseAmount, poolQuoteAmount, baseMintAccount, baseMint, feeConfig, globalConfig } = state;
    const { base } = buyQuoteInput({
      quote, slippage: 0, tradeV2: true,
      baseReserve: poolBaseAmount, quoteReserve: poolQuoteAmount, virtualQuoteReserves: pool.virtualQuoteReserves,
      baseMintAccount, baseMint, coinCreator: pool.coinCreator, creator: pool.creator, feeConfig, globalConfig,
      quoteMint: pool.quoteMint, isMayhemMode: pool.isMayhemMode, creatorFeeBps: pool.creatorFeeBps,
    });
    return { amount: base, instructions: await PUMP_AMM_SDK.buyBaseInput(state, base, slippage, { v2: true }) };
  }

  const online = new OnlinePumpSdk(connection);
  const [global, feeConfig, state] = await Promise.all([
    online.fetchGlobal(), online.fetchFeeConfig(), online.fetchBuyState(mint, me, coin.tokenProgram),
  ]);
  const common = {
    global, feeConfig, mintSupply: state.bondingCurve.tokenTotalSupply,
    bondingCurve: state.bondingCurve, curveBaseTokenBalance: state.curveBaseTokenBalance,
  };
  const amount = getBuyV3TokenAmountFromQuoteAmount({ ...common, amount: quote });
  const cost = getBuyV3QuoteAmountFromTokenAmount({ ...common, amount });
  return {
    amount,
    instructions: await PUMP_SDK.buyV3Instructions({
      bondingCurve: state.bondingCurve, associatedUserAccountInfo: state.associatedUserAccountInfo,
      mint, user: me, amount, quoteAmount: cost, slippage, tokenProgram: coin.tokenProgram,
    }),
  };
}

/**
 * Step 2: buy and burn in one transaction. Either both happen or neither does,
 * and exactly the bought amount is burned, never coins already in the wallet.
 */
export async function buyAndBurn(connection, wallet, mint, coin, budget, slippage, opts) {
  const { amount, instructions } = await buyInstructions(connection, wallet, mint, coin, budget, slippage);
  if (amount.isZero()) throw new Error("The buyback is too small to buy anything");
  const { decimals } = await getMint(connection, mint, "confirmed", coin.tokenProgram);
  const account = getAssociatedTokenAddressSync(mint, wallet.publicKey, true, coin.tokenProgram);
  const burn = createBurnCheckedInstruction(account, mint, wallet.publicKey, BigInt(amount.toString()), decimals, [], coin.tokenProgram);

  const before = await connection.getBalance(wallet.publicKey, "confirmed");
  const signature = await send(connection, [wallet], [...instructions, burn], opts);
  const spent = new BN(before - (await connection.getBalance(wallet.publicKey, "confirmed")));
  return { signature, burned: amount, decimals, spent };
}

/**
 * One full turn. Keeps no state of its own: everything is read from the chain,
 * so it is always safe to stop, restart or retry.
 */
export async function cycle(connection, wallet, settings, { pollMs } = {}) {
  const { mint, minBuyback, maxBuyback, gasReserve, slippage, priority } = settings;
  const opts = { priority, pollMs };
  const me = wallet.publicKey;
  const coin = await readCoin(connection, mint);

  if (!same(coin.pool?.coinCreator ?? coin.curve.creator, me)) {
    throw new Error("This wallet does not receive the coin's creator fees. Check MINT and the flywheel key.");
  }

  const [pending, balance] = await Promise.all([
    pendingFees(connection, me, coin), connection.getBalance(me, "confirmed"),
  ]);
  const floor = gasReserve.add(RENT_HEADROOM);
  const available = new BN(balance).add(pending).sub(floor);
  if (available.lt(minBuyback)) return { status: "waiting", pending, available };
  if (coin.curve.complete && !coin.pool) return { status: "graduating", pending, available };

  const claimed = pending.isZero() ? new BN(0) : await claimFees(connection, wallet, coin, mint, opts);
  const budget = BN.min(new BN(await connection.getBalance(me, "confirmed")).sub(floor), maxBuyback);
  if (budget.lt(minBuyback)) return { status: "waiting", pending, available: budget };

  const result = await buyAndBurn(connection, wallet, mint, coin, budget, slippage, opts);
  return { status: "burned", claimed, venue: coin.pool ? "PumpSwap" : "bonding curve", ...result };
}
