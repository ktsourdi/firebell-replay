import type { Base64EncodedWireTransaction } from "@solana/kit";
import { createKitAttempt, parseAppLogs } from "../../sdk.ts";
import { history, mockRpc, placeholder, response } from "./mock-rpc.mts";

const args = process.argv.slice(2);
if (args.length > 1 || (args.length === 1 && args[0] !== "--late-confirmation")) {
  console.error("Usage: node integration/kit/export.mts [--late-confirmation]");
  process.exit(2);
}

// Synthetic responses pass through Kit's real request and response processing.
// No endpoint, wallet, signing or submission is involved.
const rpc = mockRpc(
  ["simulateTransaction", response({
    err: { InstructionError: [2, { Custom: 6001 }] },
    logs: ["synthetic program output omitted from export"],
  })],
  ["getLatestBlockhash", response({ blockhash: "synthetic blockhash", lastValidBlockHeight: 312450 })],
  ["getBlockHeight", 312451],
  ["getSignatureStatuses", response([null])],
  ["getSignatureStatuses", response([{ confirmationStatus: "confirmed", err: null, slot: 120 }])],
);

// A deterministic clock makes the export reproducible without waiting a minute.
let ms = 0;
const quote = createKitAttempt("quote", () => ms);
const swap = createKitAttempt("swap", () => ms);

const wire = "AA==" as Base64EncodedWireTransaction;
const simulation = await rpc.simulateTransaction(wire, { encoding: "base64" }).send();
ms = 120;
quote.simulation(simulation);
if (simulation.value.err !== null) {
  ms = 121;
  quote.sendSkipped(); // An explicit choice by the example app.
}

ms = 150;
swap.blockhash(await rpc.getLatestBlockhash().send());
// The host app supplies these two observations in this synthetic flow.
ms = 350;
swap.rpcAccepted();
ms = 5000;
swap.deadlineReached();

ms = 63000;
const commitment = "finalized";
swap.blockHeight(await rpc.getBlockHeight({ commitment }).send(), commitment);

async function observeStatus(at: number) {
  const result = await rpc.getSignatureStatuses([placeholder], history).send();
  ms = at;
  swap.signatureStatus(result, history.searchTransactionHistory);
}

await observeStatus(63100);
if (args[0] === "--late-confirmation") await observeStatus(65000);

// Send only validated app observations to stdout so the CLI can read them.
const events = parseAppLogs([...quote.snapshot(), ...swap.snapshot()]);
console.log(JSON.stringify(events, null, 2));
