import assert from "node:assert/strict";
import test from "node:test";
import { diagnoseAppLogs } from "./app-logs.ts";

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
