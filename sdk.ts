/** Public API for normalized app events and offline replay. */
import { inspectAppLogs, type AttemptReport } from "./app-logs.ts";

export { createKitAttempt } from "./kit.ts";
export { createAttemptMonitor, toSpanEvent, type IncidentRow, type MonitorNotice, type MonitorOptions } from "./monitor.ts";
export { generateRegressionTest, replayIncident } from "./incident.ts";
export { diagnoseAppLogs, parseAppLogs, type AppLog } from "./app-logs.ts";
export { inspectAppLogs, type AttemptReport };
export type { Diagnosis } from "./evidence.ts";

export type ReplayReport = { version: 2; attempts: AttemptReport[] };

/** Validate a nonempty decoded JSON batch and produce the same report as the CLI. */
export function replayReport(input: unknown): ReplayReport {
  const attempts = inspectAppLogs(input);
  if (!attempts.length) throw new TypeError("Expected at least one app log.");
  return { version: 2, attempts };
}
