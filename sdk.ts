/** Public API for normalized app events and offline replay. */
export { createKitAttempt } from "./kit.ts";
export { diagnoseAppLogs, inspectAppLogs, parseAppLogs } from "./app-logs.ts";
export type { AppLog, AttemptReport } from "./app-logs.ts";
export type { Diagnosis } from "./evidence.ts";
