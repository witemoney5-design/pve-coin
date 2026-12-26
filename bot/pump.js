// The pump.fun SDK's ES-module build has a broken import in 4.3.2; its CommonJS build works.
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const pump = require("@pump-fun/pump-sdk");
const amm = require("@pump-fun/pump-swap-sdk");

export const {
  OnlinePumpSdk, PUMP_SDK, bondingCurvePda, canonicalPumpPoolPda, feeSharingConfigPda,
  getBuyTokenAmountFromSolAmount, getBuyV3QuoteAmountFromTokenAmount, getBuyV3TokenAmountFromQuoteAmount,
} = pump;
export const { OnlinePumpAmmSdk, PUMP_AMM_SDK, buyQuoteInput } = amm;
