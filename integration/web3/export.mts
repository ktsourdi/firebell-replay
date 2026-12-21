import assert from "node:assert/strict";
import { createAttemptMonitor, parseAppLogs, type IncidentRow } from "../../sdk.ts";
import { blockhash, mockConnection, placeholder, response } from "./mock-rpc.mts";

type Version = "v1" | "v3";
type Mode = "standard" | "late" | "incident";

// Synthetic app decisions and clock. Both real clients use the in-memory transport.
export async function replayExample(version: Version, mode: Mode) {
  const replies: [string, unknown][] = [
    ["simulateTransaction", response({
      err: { InstructionError: [2, { Custom: 6001 }] },
      logs: ["synthetic program output omitted from export"],
    })],
    ["getLatestBlockhash", response({ blockhash, lastValidBlockHeight: 312450 })],
    ["getBlockHeight", 312451],
  ];
  const status = "getSignatureStatuses";
  const failure = new Error("Synthetic transport interruption");
  if (mode === "incident") replies.push([status, failure]);
  replies.push([status, response([null])]);
  if (mode !== "standard") {
    replies.push([status, response([{ slot: 120, confirmations: 1, confirmationStatus: "confirmed", err: null }])]);
  }
  const { connection, simulate, done } = mockConnection(version, ...replies);
  const rows: IncidentRow[] = [];
  let ms = 0;
  const options = { now: () => ms, onNotice() {}, onObservation(row: IncidentRow) { rows.push(row); } };
  const quote = createAttemptMonitor("quote", options);
  const swap = createAttemptMonitor("swap", options);

  const simulation = await simulate();
  ms = 120;
  quote.simulation(simulation);
  if (simulation.value.err !== null) {
    ms = 121;
    quote.sendSkipped();
  }

  ms = 150;
  swap.blockhash(await connection.getLatestBlockhash());
  ms = 350;
  swap.rpcAccepted(); // The sample app supplies acceptance. No transaction is sent.
  ms = 5000;
  swap.deadlineReached();
  ms = 63000;
  const commitment = "finalized";
  swap.blockHeight(await connection.getBlockHeight(commitment), commitment);

  const history = { searchTransactionHistory: true };
  const lookup = async () => connection.getSignatureStatus(placeholder, history);
  const check = () => swap.watchStatus(lookup(), history.searchTransactionHistory);
  if (mode === "incident") {
    ms = 63050;
    await assert.rejects(check(), error => error === failure);
  }
  ms = 63100;
  await check();
  if (mode !== "standard") {
    ms = 65000;
    await check();
  }

  done();
  for (const attempt of [quote, swap]) {
    assert.ok(!attempt.stopped && !attempt.deliveryErrors && !attempt.observationErrors);
  }
  return mode === "incident" ? rows : parseAppLogs(rows);
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const version = args.includes("--legacy") ? "v1" : "v3";
  const late = args.includes("--late-confirmation");
  const incident = args.includes("--incident");
  if (args.some(arg => !["--legacy", "--late-confirmation", "--incident"].includes(arg)) ||
      new Set(args).size !== args.length || (late && incident)) {
    console.error("Usage: node integration/web3/export.mts [--legacy] [--late-confirmation | --incident]");
    process.exit(2);
  }
  const rows = await replayExample(version, incident ? "incident" : late ? "late" : "standard");
  console.log(JSON.stringify(rows, null, 2));
}
