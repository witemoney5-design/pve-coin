import {
  NATIVE_MINT, TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountIdempotentInstruction, getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import { OnlinePumpSdk, PUMP_SDK, getBuyTokenAmountFromSolAmount } from "./pump.js";
import BN from "bn.js";

/** Instructions that create the coin, with `creator` receiving every creator fee. */
export async function createInstructions(connection, { mint, launcher, creator, name, symbol, uri, devBuy }) {
  if (launcher.equals(creator)) throw new Error("The launcher and flywheel wallets must be different");
  if (Buffer.byteLength(name) > 32) throw new Error("COIN_NAME is longer than 32 bytes");
  if (Buffer.byteLength(symbol) > 10) throw new Error("COIN_SYMBOL is longer than 10 bytes");
  if (!/^https:\/\/\S+$/.test(uri) || uri.length > 200) throw new Error("METADATA_URI must be an https link");

  const coin = { mint, name, symbol, uri, creator, user: launcher, mayhemMode: false };
  if (devBuy.isZero()) return { instructions: [await PUMP_SDK.createV2Instruction(coin)], amount: new BN(0) };

  const online = new OnlinePumpSdk(connection);
  const [global, feeConfig] = await Promise.all([online.fetchGlobal(), online.fetchFeeConfig()]);
  const amount = getBuyTokenAmountFromSolAmount({
    global, feeConfig, mintSupply: null, bondingCurve: null, amount: devBuy, quoteMint: NATIVE_MINT,
  });
  // create + buy_v3 fits in one transaction, so nobody can buy in between; create + buy_v2 does not fit.
  const account = getAssociatedTokenAddressSync(mint, launcher, true, TOKEN_2022_PROGRAM_ID);
  const instructions = [
    await PUMP_SDK.createV2Instruction(coin),
    createAssociatedTokenAccountIdempotentInstruction(launcher, account, launcher, mint, TOKEN_2022_PROGRAM_ID),
    await PUMP_SDK.getBuyV3InstructionRaw({
      user: launcher, mint, amount, quoteAmount: devBuy.muln(101).divn(100), quoteMint: NATIVE_MINT,
      tokenProgram: TOKEN_2022_PROGRAM_ID, quoteTokenProgram: TOKEN_PROGRAM_ID, partialFill: false,
    }),
  ];
  return { instructions, amount };
}
