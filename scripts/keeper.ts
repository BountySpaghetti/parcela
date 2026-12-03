// Collects due installments on every active Parcela plan.
//
// Uses the TypeScript client Caatinga generates on deploy
// (bindings/parcela), so the contract ID and method types come from the
// deployment itself. Anyone can run a keeper: `collect` needs no signature
// except the fee payer's, and the money only ever goes to each plan's
// beneficiary.
//
//   npx tsx scripts/keeper.ts            one pass over all plans, then exit
//   npx tsx scripts/keeper.ts --watch 30 a pass every 30 seconds
//
// Environment: KEEPER_SECRET (or KEEPER_IDENTITY, a Stellar CLI identity,
// default parcela-platform) and RPC_URL (default: public testnet RPC).
//
// Each pass reads every plan, which is fine for a demo. A production keeper
// would follow the contract's events instead.
import { execFileSync } from "node:child_process";
import { Keypair } from "@stellar/stellar-sdk";
import { basicNodeSigner } from "@stellar/stellar-sdk/contract";
import { Client, networks } from "../bindings/parcela/index.ts";

const network = networks.testnet;
const rpcUrl = process.env.RPC_URL ?? "https://soroban-testnet.stellar.org";
const secret =
  process.env.KEEPER_SECRET ??
  execFileSync("stellar", ["keys", "show", process.env.KEEPER_IDENTITY ?? "parcela-platform"])
    .toString()
    .trim();
const keeper = Keypair.fromSecret(secret);

const parcela = new Client({
  ...network,
  rpcUrl,
  allowHttp: rpcUrl.startsWith("http://"),
  publicKey: keeper.publicKey(),
  ...basicNodeSigner(keeper, network.networkPassphrase),
});

const brlt = (v: bigint) => (Number(v) / 1e7).toString();

async function pass(): Promise<void> {
  const count = (await parcela.plan_count()).result;
  const now = BigInt(Math.floor(Date.now() / 1000));
  let due = 0;
  for (let id = 0n; id < count; id++) {
    const read = (await parcela.plan({ id })).result;
    if (read.isErr()) continue;
    const plan = read.unwrap();
    if (plan.status.tag !== "Active" || plan.due_at > now) continue;
    due++;

    // Simulating first uses the ledger's clock, which runs a few seconds
    // behind ours: a plan that isn't due on-chain yet is left for next pass.
    const tx = await parcela.collect({ id });
    if (tx.result.isErr()) {
      console.log(`plan ${id}: not collected (${tx.result.unwrapErr().message})`);
      continue;
    }
    const sent = await tx.signAndSend();
    const p = sent.result.unwrap();
    const res = sent.getTransactionResponse;
    const hash = sent.sendTransactionResponse?.hash ?? "";
    // In SDK 17 `feeCharged` is a bigint field; older SDKs made it a method.
    const result = (res as { resultXdr?: { feeCharged?: unknown } } | undefined)?.resultXdr;
    const charged = result?.feeCharged;
    const fee = typeof charged === "function" ? String(charged.call(result)) : String(charged ?? "?");
    const what =
      p.amount === 0n
        ? `nothing available, failed attempt recorded, ${brlt(p.outstanding)} BRLT owed`
        : `collected ${brlt(p.amount)} BRLT (fee ${brlt(p.fee)}), ${brlt(p.outstanding)} owed on the current installment`;
    console.log(`plan ${id}: ${what}, status ${p.status.tag}`);
    console.log(`plan ${id}: tx ${hash} fee ${fee} stroops`);
  }
  console.log(`pass done: ${count} plans, ${due} due`);
}

const watch = process.argv.indexOf("--watch");
if (watch === -1) {
  await pass();
} else {
  const every = Number(process.argv[watch + 1] ?? 30) * 1000;
  for (;;) {
    await pass().catch((e) => console.error(`pass failed: ${e}`));
    await new Promise((r) => setTimeout(r, every));
  }
}
