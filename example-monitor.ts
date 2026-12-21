import { createAttemptMonitor, type MonitorNotice } from "./sdk.ts";

// One synthetic user action with two submissions. The host app already knows
// which attempt each observation belongs to. Arrival order can differ from time.
type BackendEvent = { attempt: "A" | "B"; ms: number } & (
  | { kind: "recent_hash"; limit: number }
  | { kind: "final_height"; height: number }
  | { kind: "rpc_returned_signature" | "screen_timeout" | "confirmed_ok" | "history_null" | "history_transport_error" }
);

export const exampleEvents: BackendEvent[] = [
  { attempt: "A", ms: 80, kind: "recent_hash", limit: 802100 },
  { attempt: "A", ms: 260, kind: "rpc_returned_signature" },
  { attempt: "A", ms: 5100, kind: "screen_timeout" },
  { attempt: "B", ms: 110, kind: "recent_hash", limit: 802114 },
  { attempt: "B", ms: 300, kind: "rpc_returned_signature" },
  { attempt: "B", ms: 1550, kind: "confirmed_ok" },
  { attempt: "A", ms: 64400, kind: "final_height", height: 802101 },
  { attempt: "A", ms: 48500, kind: "history_null" },
  { attempt: "A", ms: 65000, kind: "history_transport_error" },
];

// This mapping is specific to the example app. Never forward a raw RPC payload.
export function monitorAction(onNotice: (notice: MonitorNotice) => unknown) {
  const attempts = {
    A: createAttemptMonitor("A", { onNotice }),
    B: createAttemptMonitor("B", { onNotice }),
  };
  function record(row: BackendEvent) {
    const monitor = attempts[row.attempt];
    const base = { attemptId: row.attempt, elapsedMs: row.ms };
    switch (row.kind) {
      case "recent_hash":
        return monitor.observe({ ...base, event: "blockhash_observed", lastValidBlockHeight: row.limit });
      case "rpc_returned_signature":
        return monitor.observe({ ...base, event: "rpc_accepted" });
      case "screen_timeout":
        return monitor.observe({ ...base, event: "deadline_reached" });
      case "confirmed_ok":
        return monitor.observe({ ...base, event: "confirmed", execution: "success" });
      case "final_height":
        return monitor.observe({ ...base, event: "finalized_height", height: row.height });
      case "history_null":
        return monitor.observe({ ...base, event: "status_missing", historySearched: true });
      case "history_transport_error":
        return monitor.statusLookupFailed(true, row.ms);
    }
  }
  return { attempts, record };
}

if (import.meta.main) {
  // One line per notice, emitted when the backend observes the change.
  const action = monitorAction(notice => console.log(JSON.stringify(notice)));
  for (const event of exampleEvents) action.record(event);
}
