import assert from "node:assert/strict";
import test from "node:test";
import { createKitAttempt, inspectAppLogs } from "./sdk.ts";

test("reports cite original rows across retries without changing the input", () => {
  const input = [
    { attemptId: "first", elapsedMs: 16, event: "send_skipped" },
    { attemptId: "retry", elapsedMs: 8, event: "rpc_accepted" },
    { attemptId: "first", elapsedMs: 15, event: "simulation_error", instructionIndex: 2, customCode: 6001 },
    { attemptId: "retry", elapsedMs: 9, event: "deadline_reached" },
  ];
  const original = structuredClone(input);
  const [first, retry] = inspectAppLogs(input);
  assert.deepEqual(input, original);
  assert.equal(first.code, "send_skipped");
  assert.deepEqual(first.evidence, [
    { index: 2, elapsedMs: 15, event: "simulation_error" },
    { index: 0, elapsedMs: 16, event: "send_skipped" },
  ]);
  assert.equal(retry.code, "unknown");
  assert.deepEqual(retry.evidence.map(e => e.index), [1, 3]);
  assert.match(retry.nextCheck ?? "", /status/);
});

test("distinguishes a stale history lookup from a subsequent miss, even at tied times", () => {
  const attempt = createKitAttempt("swap", () => 0);
  attempt.blockhash({ value: { lastValidBlockHeight: 1n } });
  attempt.rpcAccepted();
  attempt.signatureStatus({ value: [null] }, true);
  attempt.blockHeight(2n, "finalized");
  const report = () => inspectAppLogs(attempt.snapshot())[0];
  assert.deepEqual(report().evidence.map(e => e.index), [0, 1, 3]);
  assert.match(report().nextCheck ?? "", /history/);
  attempt.signatureStatus({ value: [null] }, true);
  assert.deepEqual(report().evidence.map(e => e.index), [0, 1, 3, 4]);
  assert.match(report().nextCheck ?? "", /unknown/);
  attempt.signatureStatus({ value: [{ confirmationStatus: "finalized", err: null }] }, true);
  assert.equal(report().code, "confirmed");
  assert.deepEqual(report().evidence.map(e => e.index), [5]);
  assert.equal(report().nextCheck, null);
});

test("conflicting validity bounds cannot imply expiry", () => {
  const attempt = createKitAttempt("swap");
  attempt.blockhash({ value: { lastValidBlockHeight: 10n } });
  attempt.blockhash({ value: { lastValidBlockHeight: 5n } });
  attempt.rpcAccepted();
  attempt.blockHeight(7n, "finalized");
  const [report] = inspectAppLogs(attempt.snapshot());
  assert.equal(report.code, "unknown");
  assert.deepEqual(report.evidence.map(e => e.index), [0, 1]);
  assert.match(report.nextCheck ?? "", /attempt ID/);
});

test("rejects identifying values before the recorder can export them", () => {
  assert.throws(() => createKitAttempt("sensitive@example.org"), { message: "Invalid attempt ID." });
  assert.throws(() => inspectAppLogs([{ attemptId: "swap", event: "send_skipped", elapsedMs: 1, raw: "secret" }]),
    { message: "Invalid app log at index 0." });
});
