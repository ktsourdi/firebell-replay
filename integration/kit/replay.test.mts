import assert from "node:assert/strict";
import test from "node:test";
import {
  createSolanaRpcFromTransport,
  isJsonRpcPayload,
  signature,
  type Base64EncodedWireTransaction,
} from "@solana/kit";
import { createKitAttempt, inspectAppLogs } from "../../sdk.ts";

// Only Kit's request builder and response transformer run. The transport returns
// synthetic JSON-RPC results in order and fails on unexpected calls.
function mockRpc(...replies: [method: string, result: unknown][]) {
  return createSolanaRpcFromTransport(async <T,>({ payload }: { payload: unknown }) => {
    assert.ok(isJsonRpcPayload(payload) && "id" in payload);
    const reply = replies.shift();
    assert.ok(reply, `Unexpected request for ${payload.method}`);
    assert.equal(payload.method, reply[0]);
    if (payload.method === "getSignatureStatuses") {
      assert.deepEqual(payload.params, [[placeholder], { searchTransactionHistory: true }]);
    }
    return { id: payload.id, jsonrpc: "2.0", result: reply[1] } as T;
  });
}

const response = (value: unknown) => ({ context: { slot: 123 }, value });
const placeholder = signature("1".repeat(64));
const history = { searchTransactionHistory: true };

test("Kit decodes a simulation error and only the app decides to skip sending", async () => {
  const rpc = mockRpc(["simulateTransaction", response({
    err: { InstructionError: [2, { Custom: 6001 }] },
    logs: ["private program output"],
  })]);
  const attempt = createKitAttempt("swap", () => 0);
  const wire = "AA==" as Base64EncodedWireTransaction;
  const simulation = await rpc.simulateTransaction(wire, { encoding: "base64" }).send();
  assert.deepEqual(simulation.value.err, { InstructionError: [2n, { Custom: 6001n }] });
  attempt.simulation(simulation);
  assert.equal(inspectAppLogs(attempt.snapshot())[0].code, "unknown");

  attempt.sendSkipped();
  assert.deepEqual(attempt.snapshot(), [
    { attemptId: "swap", elapsedMs: 0, event: "simulation_error", instructionIndex: 2, customCode: 6001 },
    { attemptId: "swap", elapsedMs: 0, event: "send_skipped" },
  ]);
  const [report] = inspectAppLogs(attempt.snapshot());
  assert.equal(report.code, "send_skipped");
  assert.deepEqual(report.evidence.map(e => e.index), [0, 1]);
});

test("a later Kit status resolves an expired window even after a history miss", async () => {
  const rpc = mockRpc(
    ["getLatestBlockhash", response({ blockhash: "private blockhash", lastValidBlockHeight: 20 })],
    ["getBlockHeight", 21],
    ["getSignatureStatuses", response([null])],
    ["getSignatureStatuses", response([{ confirmationStatus: "confirmed", err: null, slot: 99 }])],
  );
  let time = 0;
  const attempt = createKitAttempt("swap", () => time++);
  const latest = await rpc.getLatestBlockhash().send();
  assert.equal(latest.value.lastValidBlockHeight, 20n);
  attempt.blockhash(latest);
  attempt.rpcAccepted();
  attempt.deadlineReached();
  assert.equal(inspectAppLogs(attempt.snapshot())[0].code, "unknown");

  const commitment = "finalized";
  attempt.blockHeight(await rpc.getBlockHeight({ commitment }).send(), commitment);
  const observe = async () => {
    const result = await rpc.getSignatureStatuses([placeholder], history).send();
    attempt.signatureStatus(result, history.searchTransactionHistory);
  };
  await observe();
  assert.deepEqual(attempt.snapshot(), [
    { attemptId: "swap", elapsedMs: 1, event: "blockhash_observed", lastValidBlockHeight: 20 },
    { attemptId: "swap", elapsedMs: 2, event: "rpc_accepted" },
    { attemptId: "swap", elapsedMs: 3, event: "deadline_reached" },
    { attemptId: "swap", elapsedMs: 4, event: "finalized_height", height: 21 },
    { attemptId: "swap", elapsedMs: 5, event: "status_missing", historySearched: true },
  ]);
  const [closed] = inspectAppLogs(attempt.snapshot());
  assert.equal(closed.code, "window_closed");
  assert.deepEqual(closed.evidence.map(e => e.index), [0, 1, 3, 4]);
  assert.match(closed.nextCheck ?? "", /unknown/);

  await observe();
  const [resolved] = inspectAppLogs(attempt.snapshot());
  assert.equal(resolved.code, "confirmed");
  assert.deepEqual(resolved.evidence, [{ index: 5, elapsedMs: 6, event: "confirmed" }]);
  assert.equal(resolved.nextCheck, null);
});

test("a finalized execution error retains only its category", async () => {
  const rpc = mockRpc(["getSignatureStatuses", response([{
    confirmationStatus: "finalized",
    err: { InstructionError: [1, { Custom: 7001 }] },
    slot: 99,
  }])]);
  const attempt = createKitAttempt("swap", () => 0);
  const result = await rpc.getSignatureStatuses([placeholder], history).send();
  attempt.signatureStatus(result, history.searchTransactionHistory);
  assert.deepEqual(attempt.snapshot(), [
    { attemptId: "swap", elapsedMs: 0, event: "confirmed", execution: "error" },
  ]);
  const [report] = inspectAppLogs(attempt.snapshot());
  assert.equal(report.code, "executed_with_error");
  assert.deepEqual(report.evidence.map(e => e.index), [0]);
});

test("a processed status and a failed lookup supply no confirmation or history miss", async () => {
  const attempt = createKitAttempt("swap", () => 0);
  attempt.rpcAccepted();
  const rpc = mockRpc(["getSignatureStatuses", response([{
    confirmationStatus: "processed", err: null, slot: 99,
  }])]);
  const early = await rpc.getSignatureStatuses([placeholder], history).send();
  attempt.signatureStatus(early, history.searchTransactionHistory);

  const unavailable = createSolanaRpcFromTransport(async () => {
    throw new Error("Synthetic transport failure");
  });
  await assert.rejects(async () => {
    const result = await unavailable.getSignatureStatuses([placeholder], history).send();
    attempt.signatureStatus(result, history.searchTransactionHistory);
  }, /Synthetic transport failure/);
  assert.deepEqual(attempt.snapshot(), [{ attemptId: "swap", elapsedMs: 0, event: "rpc_accepted" }]);
  assert.equal(inspectAppLogs(attempt.snapshot())[0].code, "unknown");
});
