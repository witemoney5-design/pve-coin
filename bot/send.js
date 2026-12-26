import { ComputeBudgetProgram, TransactionMessage, VersionedTransaction } from "@solana/web3.js";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Simulates, sends and confirms one transaction. Throws unless it landed.
 * With dryRun it stops after the simulation.
 */
export async function send(connection, signers, instructions, { priority = 0, dryRun = false, pollMs = 2000 } = {}) {
  const build = (units, blockhash) => {
    const tx = new VersionedTransaction(
      new TransactionMessage({
        payerKey: signers[0].publicKey,
        recentBlockhash: blockhash,
        instructions: [
          ComputeBudgetProgram.setComputeUnitLimit({ units }),
          ComputeBudgetProgram.setComputeUnitPrice({ microLamports: priority }),
          ...instructions,
        ],
      }).compileToV0Message(),
    );
    tx.sign(signers);
    if (tx.serialize().length > 1232) throw new Error("This is too big for one Solana transaction. Use a shorter METADATA_URI or name.");
    return tx;
  };

  const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash("confirmed");
  const { value: sim } = await connection.simulateTransaction(build(1_400_000, blockhash), { commitment: "confirmed" });
  if (sim.err) {
    throw new Error(`Simulation failed: ${JSON.stringify(sim.err)}\n${(sim.logs ?? []).slice(-6).join("\n")}`);
  }
  if (dryRun) return null;

  const units = Math.min(1_400_000, Math.ceil((sim.unitsConsumed ?? 400_000) * 1.25) + 5_000);
  const raw = build(units, blockhash).serialize();
  const signature = await connection.sendRawTransaction(raw, { skipPreflight: true, maxRetries: 0 });

  for (;;) {
    const { value } = await connection.getSignatureStatuses([signature]);
    const status = value[0];
    if (status?.err) throw new Error(`Transaction ${signature} failed: ${JSON.stringify(status.err)}`);
    if (status?.confirmationStatus === "confirmed" || status?.confirmationStatus === "finalized") return signature;
    if ((await connection.getBlockHeight("confirmed")) > lastValidBlockHeight) {
      throw new Error(`Transaction ${signature} expired without landing`);
    }
    await connection.sendRawTransaction(raw, { skipPreflight: true, maxRetries: 0 }).catch(() => {});
    await sleep(pollMs);
  }
}
