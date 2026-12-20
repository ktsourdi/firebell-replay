import assert from "node:assert/strict";
import test from "node:test";
import { createKitAttempt, diagnoseAppLogs } from "./sdk.ts";

test("records a custom program error without copying logs or inferring the send decision", () => {
  let time = 100;
  const attempt = createKitAttempt("swap", () => time);
  const response = {
    value: { err: { InstructionError: [2, { Custom: 6001 }] }, logs: ["private"] },
  };
  time += 12;
  attempt.simulation(response);
  const before = attempt.snapshot();
  attempt.sendSkipped();
  assert.deepEqual(before, [
    { attemptId: "swap", elapsedMs: 12, event: "simulation_error", instructionIndex: 2, customCode: 6001 },
  ]);
  assert.equal(diagnoseAppLogs(before).get("swap")?.code, "unknown");
  assert.equal(diagnoseAppLogs(attempt.snapshot()).get("swap")?.code, "send_skipped");
});

test("keeps only the category for other simulation errors and skips unsafe heights", () => {
  const attempt = createKitAttempt("swap");
  for (const err of [null, "BlockhashNotFound", { InstructionError: [0, "InvalidArgument"] }]) {
    attempt.simulation({ value: { err } });
  }
  for (const height of [-1n, 9007199254740993n]) {
    attempt.blockhash({ value: { lastValidBlockHeight: height } });
    attempt.blockHeight(height, "finalized");
  }
  assert.deepEqual(attempt.snapshot().map(log => log.event),
    ["simulation_succeeded", "simulation_other_error", "simulation_other_error"]);
});

test("a later simulation supersedes earlier error details and rejects non-boolean history options", () => {
  const attempt = createKitAttempt("swap");
  attempt.simulation({ value: { err: { InstructionError: [2, { Custom: 6001 }] } } });
  attempt.simulation({ value: { err: null } });
  attempt.sendSkipped();
  attempt.signatureStatus({ value: [null] }, { private: "data" } as unknown as boolean);
  assert.equal(attempt.snapshot().length, 3);
  assert.equal(diagnoseAppLogs(attempt.snapshot()).get("swap")?.title, "Send skipped");
});

test("normalizes bigint instruction errors from the Kit RPC transformer without truncation", () => {
  const attempt = createKitAttempt("swap", () => 0);
  for (const [index, code] of [[256n, 1n], [1n, 4294967296n], [2n, 6001n]]) {
    attempt.simulation({ value: { err: { InstructionError: [index, { Custom: code }] } } });
  }
  assert.deepEqual(attempt.snapshot(), [
    { attemptId: "swap", elapsedMs: 0, event: "simulation_other_error" },
    { attemptId: "swap", elapsedMs: 0, event: "simulation_other_error" },
    { attemptId: "swap", elapsedMs: 0, event: "simulation_error", instructionIndex: 2, customCode: 6001 },
  ]);
});

test("requires a finalized height and preserves the exact history flag for a missing status", () => {
  const attempt = createKitAttempt("swap");
  const blockhash = { value: { blockhash: "private", lastValidBlockHeight: 20n } };
  attempt.blockhash(blockhash);
  attempt.rpcAccepted();
  attempt.deadlineReached();
  attempt.blockHeight(21n, "confirmed");
  assert.equal(diagnoseAppLogs(attempt.snapshot()).get("swap")?.code, "unknown");
  attempt.blockHeight(21n, "finalized");
  attempt.signatureStatus({ value: [null] }, false);
  const recent = diagnoseAppLogs(attempt.snapshot()).get("swap");
  assert.equal(recent?.code, "window_closed");
  assert.match(recent?.detail ?? "", /history lookup is needed/);
  attempt.signatureStatus({ value: [null] }, true);
  assert.match(diagnoseAppLogs(attempt.snapshot()).get("swap")?.detail ?? "", /No confirmation observed/);
  attempt.signatureStatus({ value: [{ confirmationStatus: "confirmed", err: null }] }, true);
  assert.equal(diagnoseAppLogs(attempt.snapshot()).get("swap")?.code, "confirmed");
  assert.doesNotMatch(JSON.stringify(attempt.snapshot()), /private/);
});

test("distinguishes weak evidence and ambiguous batches from a confirmed execution error", () => {
  const attempt = createKitAttempt("swap");
  const failure = { confirmationStatus: "finalized", err: { InstructionError: [0, "private"] } } as const;
  attempt.signatureStatus({ value: [] }, true);
  attempt.signatureStatus({ value: [failure, null] }, true);
  attempt.signatureStatus({ value: [{ confirmationStatus: "processed", err: "AccountNotFound" }] }, true);
  attempt.signatureStatus({ value: [{ confirmationStatus: null, err: null }] }, true);
  assert.deepEqual(attempt.snapshot(), []);
  attempt.signatureStatus({ value: [failure] }, true);
  assert.equal(diagnoseAppLogs(attempt.snapshot()).get("swap")?.code, "executed_with_error");
  assert.doesNotMatch(JSON.stringify(attempt.snapshot()), /private/);
});
