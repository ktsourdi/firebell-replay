import { diagnoseAppLogs, type AppLog } from "./app-logs.ts";

// Synthetic excerpts. Each status record is already correlated with its own attempt
// by the app. No wallet address, signature, transaction bytes or raw errors enter the adapter.
const logs = [
  { attemptId: "attempt-1", elapsedMs: 120, event: "simulation_error", instructionIndex: 2, customCode: 6001 },
  { attemptId: "attempt-1", elapsedMs: 121, event: "send_skipped" },
  { attemptId: "attempt-2", elapsedMs: 150, event: "blockhash_observed", lastValidBlockHeight: 312450 },
  { attemptId: "attempt-2", elapsedMs: 350, event: "rpc_accepted" },
  { attemptId: "attempt-2", elapsedMs: 5000, event: "deadline_reached" },
  { attemptId: "attempt-2", elapsedMs: 63000, event: "finalized_height", height: 312451 },
  { attemptId: "attempt-2", elapsedMs: 63100, event: "status_missing", historySearched: true },
] as const satisfies readonly AppLog[];

for (const [id, diagnosis] of diagnoseAppLogs(logs)) {
  console.log(`${id} · ${diagnosis.code}\n  ${diagnosis.detail}`);
}
