import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  createSolanaRpcFromTransport,
  isJsonRpcPayload,
  isSolanaError,
  SOLANA_ERROR__JSON_RPC__SERVER_ERROR_SEND_TRANSACTION_PREFLIGHT_FAILURE as PREFLIGHT_FAILURE,
  type Base64EncodedWireTransaction,
} from "@solana/kit";
import { createAttemptMonitor, createKitAttempt, inspectAppLogs, type MonitorNotice } from "../../sdk.ts";
import { history, mockRpc, placeholder, response } from "./mock-rpc.mts";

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

const root = new URL("../../", import.meta.url);
const example = (filename: string) => JSON.parse(readFileSync(new URL("examples/" + filename, root), "utf8"));

function run(args: string[], input?: string) {
  const result = spawnSync(process.execPath, args, { cwd: root, input, encoding: "utf8", timeout: 10000 });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}

test("the Kit export and CLI reproduce both published JSON examples", () => {
  const events = run(["integration/kit/export.mts"]);
  assert.deepEqual(JSON.parse(events), example("attempts.json"));
  assert.deepEqual(JSON.parse(run(["cli.ts"], events)), example("report.json"));
});

test("a later confirmation adds one event and resolves only the matching attempt", () => {
  const events = run(["integration/kit/export.mts", "--late-confirmation"]);
  assert.deepEqual(JSON.parse(events), [
    ...example("attempts.json"),
    { attemptId: "swap", elapsedMs: 65000, event: "confirmed", execution: "success" },
  ]);
  const { attempts } = JSON.parse(run(["cli.ts"], events));
  assert.equal(attempts.length, 2);
  assert.deepEqual(attempts[0], example("report.json").attempts[0]);
  assert.equal(attempts[1].attemptId, "swap");
  assert.equal(attempts[1].code, "confirmed");
  assert.deepEqual(attempts[1].evidence, [{ index: 7, elapsedMs: 65000, event: "confirmed" }]);
  assert.equal(attempts[1].nextCheck, null);
});

test("the offline export rejects unsupported arguments without echoing them", () => {
  const result = spawnSync(process.execPath, ["integration/kit/export.mts", "--private-value"],
    { cwd: root, encoding: "utf8", timeout: 10000 });
  assert.equal(result.status, 2);
  assert.equal(result.stdout, "");
  assert.match(result.stderr, /Usage/);
  assert.doesNotMatch(result.stderr, /private-value/);
});

test("the monitor preserves Kit lookups and reports a failure separately from late confirmation", async () => {
  const failure = new Error(`private transport error for ${placeholder}`);
  let calls = 0;
  const rpc = createSolanaRpcFromTransport(async <T,>({ payload }: { payload: unknown }) => {
    assert.ok(isJsonRpcPayload(payload) && "id" in payload);
    if (++calls === 1) throw failure;
    const result = response([{ confirmationStatus: "confirmed", err: null, slot: 99 }]);
    return { id: payload.id, jsonrpc: "2.0", result } as T;
  });
  const lookup = () => rpc.getSignatureStatuses([placeholder], history).send();
  const notices: MonitorNotice[] = [];
  const attempt = createAttemptMonitor("swap", { now: () => 0, onNotice: event => { notices.push(event); } });
  attempt.rpcAccepted();
  assert.equal(notices.length, 0);
  attempt.deadlineReached();
  const before = attempt.snapshot();
  assert.deepEqual(notices, [{ kind: "diagnosis", trigger: "deadline_reached", report: inspectAppLogs(before)[0] }]);
  await assert.rejects(attempt.watchStatus(lookup(), true), error => error === failure);
  assert.equal(calls, 1);
  assert.deepEqual(attempt.snapshot(), before);
  assert.deepEqual(notices.slice(1), [
    { kind: "status_lookup_failed", attemptId: "swap", elapsedMs: 0, historySearched: true },
  ]);

  const later = lookup();
  assert.equal(await attempt.watchStatus(later, true), await later);
  assert.equal(calls, 2);
  const [report] = inspectAppLogs(attempt.snapshot());
  assert.equal(report.code, "confirmed");
  assert.deepEqual(notices.slice(2), [{ kind: "diagnosis", trigger: "confirmed", report }]);
  assert.doesNotMatch(JSON.stringify(notices), /private transport error|1{64}/);
});

test("only a preflight answer from Kit records a rejection, and a lost response stays uncertain", async () => {
  const replies = [
    { code: -32002, message: "private failure", data: { err: "AlreadyProcessed", logs: [] } },
    new DOMException("private timeout", "TimeoutError"),
  ];
  const rpc = createSolanaRpcFromTransport(async <T,>({ payload }: { payload: unknown }) => {
    assert.ok(isJsonRpcPayload(payload) && "id" in payload);
    const reply = replies.shift();
    if (reply instanceof Error) throw reply;
    return { id: payload.id, jsonrpc: "2.0", error: reply } as T;
  });
  const attempt = createKitAttempt("swap", () => 0);
  const wire = "AA==" as Base64EncodedWireTransaction;
  for (let i = 0; i < 2; i++) {
    await assert.rejects(rpc.sendTransaction(wire, { encoding: "base64" }).send(), error => {
      // Keep this rule in sync with docs/solana-kit.md.
      if (isSolanaError(error, PREFLIGHT_FAILURE)) attempt.sendRejected();
      else attempt.sendUncertain();
      return true;
    });
  }
  assert.deepEqual(attempt.snapshot().map(row => row.event), ["send_rejected", "send_uncertain"]);
  assert.equal(inspectAppLogs(attempt.snapshot())[0].code, "unknown");
});
