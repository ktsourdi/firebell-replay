import assert from "node:assert/strict";
import test from "node:test";
import { diagnoseAppLogs, parseAppLogs, type AppLog } from "./app-logs.ts";

test("rejects malformed or unexpected JSON without leaking its contents", () => {
  const base = { attemptId: "a", elapsedMs: 1, event: "rpc_accepted" };
  assert.throws(() => parseAppLogs(null), /array/);
  for (const row of [
    null, { event: undefined }, { attemptId: "" }, { attemptId: "a".repeat(32) }, { elapsedMs: -1 },
    { elapsedMs: Infinity }, { event: "other" }, { signature: "sensitive" },
    { event: "confirmed" }, { event: "confirmed", execution: "failed" },
    { event: "simulation_error", instructionIndex: 2, customCode: "sensitive" },
    { event: "simulation_error", instructionIndex: 256, customCode: 0 },
    { event: "simulation_error", instructionIndex: 2, customCode: 2 ** 32 },
    { event: "blockhash_observed", lastValidBlockHeight: -1 },
    { event: "finalized_height", height: 1.5 },
    { event: "finalized_height", height: 2 ** 53 },
    { event: "status_missing", historySearched: "false" },
  ]) {
    const logs = [base, row && { ...base, ...row }];
    const expected = { name: "TypeError", message: "Invalid app log at index 1." };
    assert.throws(() => parseAppLogs(logs), expected);
    assert.throws(() => diagnoseAppLogs(logs as AppLog[]), expected);
  }
});

test("contradictory claims stay unresolved regardless of input order", () => {
  const base = { attemptId: "a", elapsedMs: 1 };
  const ok = { ...base, event: "confirmed", execution: "success" } as const;
  const failed = { ...ok, execution: "error" } as const;
  const skip = { ...base, event: "send_skipped" } as const;
  const sent = { ...base, event: "rpc_accepted" } as const;
  for (const logs of [[skip, ok], [skip, sent, ok], [ok, failed]]) {
    for (const order of [logs, logs.toReversed()]) {
      assert.equal(diagnoseAppLogs(order).get("a")?.code, "unknown");
    }
  }
  assert.equal(diagnoseAppLogs([ok, ok]).get("a")?.code, "confirmed");
  assert.equal(diagnoseAppLogs([failed, failed]).get("a")?.code, "executed_with_error");
});

test("sorts interleaved log records while keeping retries separate", () => {
  const results = diagnoseAppLogs([
    { attemptId: "retry", elapsedMs: 3, event: "confirmed", execution: "success" },
    { attemptId: "first", elapsedMs: 1, event: "simulation_error", instructionIndex: 2, customCode: 6001 },
    { attemptId: "retry", elapsedMs: 2, event: "deadline_reached" },
    { attemptId: "first", elapsedMs: 2, event: "send_skipped" },
    { attemptId: "retry", elapsedMs: 1, event: "rpc_accepted" },
  ]);
  assert.equal(results.get("first")?.code, "send_skipped");
  assert.equal(results.get("retry")?.code, "confirmed");
});

test("keeps a timeout unresolved and distinguishes it from an expired validity window", () => {
  const base = [
    { attemptId: "swap", elapsedMs: 1, event: "blockhash_observed", lastValidBlockHeight: 20 },
    { attemptId: "swap", elapsedMs: 2, event: "rpc_accepted" },
    { attemptId: "swap", elapsedMs: 3, event: "deadline_reached" },
  ] as const;
  assert.equal(diagnoseAppLogs(base).get("swap")?.code, "unknown");
  const expired = diagnoseAppLogs([
    ...base,
    { attemptId: "swap", elapsedMs: 4, event: "finalized_height", height: 21 },
    { attemptId: "swap", elapsedMs: 5, event: "status_missing", historySearched: true },
  ]);
  assert.equal(expired.get("swap")?.code, "window_closed");
  assert.match(expired.get("swap")?.detail ?? "", /No confirmation observed/);
});
