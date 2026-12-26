// Read-only view of the coin. Needs no private key.
import { getMint } from "@solana/spl-token";
import { botSettings, connect, toSol } from "./config.js";
import { pendingFees, readCoin } from "./flywheel.js";

const connection = connect();
const { mint } = botSettings();
const coin = await readCoin(connection, mint);
const creator = coin.pool?.coinCreator ?? coin.curve.creator;
const { supply, decimals } = await getMint(connection, mint, "confirmed", coin.tokenProgram);
const burned = 1e9 - Number(supply) / 10 ** decimals;
console.log(`Trading on     ${coin.pool ? "PumpSwap (graduated)" : "bonding curve"}
Flywheel       ${creator.toBase58()}
Fees waiting   ${toSol(await pendingFees(connection, creator, coin))} SOL
Wallet         ${toSol(await connection.getBalance(creator))} SOL
Burned         ${burned.toLocaleString("en-US")} coins (${(burned / 1e7).toFixed(4)}% of supply)`);
