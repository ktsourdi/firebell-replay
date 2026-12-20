import { diagnose, type Diagnosis, type Observation } from "./evidence.ts";

type LogFields = { readonly attemptId: string; readonly elapsedMs: number };

/**
 * An allowlisted record emitted by the application after observing an event.
 * Use an opaque local ID per send attempt and one elapsed-time clock.
 */
export type AppLog = LogFields & (
  | { readonly event: "simulation_error"; readonly instructionIndex: number; readonly customCode: number }
  | { readonly event: "send_skipped" }
  | { readonly event: "blockhash_observed"; readonly lastValidBlockHeight: number }
  | { readonly event: "rpc_accepted" }
  | { readonly event: "deadline_reached" }
  | { readonly event: "finalized_height"; readonly height: number }
  | { readonly event: "status_missing"; readonly historySearched: boolean }
  | { readonly event: "confirmed"; readonly execution: "success" | "error" }
);

function unsigned(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
}

function isAppLog(value: unknown): value is AppLog {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const row = value as Record<string, unknown>;
  const keys = Object.keys(row);
  const fields = (...extra: string[]) =>
    keys.length === 3 + extra.length &&
    ["attemptId", "elapsedMs", "event", ...extra].every(key => keys.includes(key));
  if (typeof row.attemptId !== "string" || !/^[A-Za-z0-9_-]{1,31}$/.test(row.attemptId) ||
      typeof row.elapsedMs !== "number" || !Number.isFinite(row.elapsedMs) || row.elapsedMs < 0) {
    return false;
  }
  switch (row.event) {
    case "simulation_error":
      return fields("instructionIndex", "customCode") &&
        unsigned(row.instructionIndex) && row.instructionIndex <= 255 &&
        unsigned(row.customCode) && row.customCode <= 0xffffffff;
    case "blockhash_observed":
      return fields("lastValidBlockHeight") && unsigned(row.lastValidBlockHeight);
    case "finalized_height":
      return fields("height") && unsigned(row.height);
    case "status_missing":
      return fields("historySearched") && typeof row.historySearched === "boolean";
    case "confirmed":
      return fields("execution") && (row.execution === "error" || row.execution === "success");
    case "send_skipped":
    case "rpc_accepted":
    case "deadline_reached":
      return fields();
    default:
      return false;
  }
}

/** Validate decoded JSON without quoting potentially private input in errors. */
export function parseAppLogs(input: unknown): readonly AppLog[] {
  if (!Array.isArray(input)) throw new TypeError("Expected an array of app logs.");
  for (const [index, row] of input.entries()) {
    if (!isAppLog(row)) throw new TypeError(`Invalid app log at index ${index}.`);
  }
  return input;
}

function toObservation(log: AppLog): Observation {
  switch (log.event) {
    case "simulation_error":
      return {
        kind: "simulateTransaction",
        err: { InstructionError: [log.instructionIndex, { Custom: log.customCode }] },
      };
    case "send_skipped":
      return { kind: "sendSkipped" };
    case "blockhash_observed":
      return { kind: "getLatestBlockhash", lastValidBlockHeight: log.lastValidBlockHeight };
    case "rpc_accepted":
      return { kind: "sendTransaction", signatureReturned: true };
    case "deadline_reached":
      return { kind: "timeout" };
    case "finalized_height":
      return { kind: "getBlockHeight", commitment: "finalized", blockHeight: log.height };
    case "status_missing":
      return { kind: "getSignatureStatuses", searchTransactionHistory: log.historySearched, status: null };
    case "confirmed":
      return {
        kind: "getSignatureStatuses",
        searchTransactionHistory: false,
        status: { confirmationStatus: "confirmed", err: log.execution === "error" ? "execution_error" : null },
      };
  }
}

/** Diagnose interleaved attempts independently. Input order breaks timestamp ties. */
export function diagnoseAppLogs(logs: readonly AppLog[]): Map<string, Diagnosis> {
  const attempts = new Map<string, AppLog[]>();

  for (const log of parseAppLogs(logs)) {
    const attempt = attempts.get(log.attemptId);
    if (attempt) {
      attempt.push(log);
    } else {
      attempts.set(log.attemptId, [log]);
    }
  }

  const results = new Map<string, Diagnosis>();
  for (const [id, attempt] of attempts) {
    attempt.sort((a, b) => a.elapsedMs - b.elapsedMs);
    results.set(id, diagnose(attempt.map(toObservation)));
  }
  return results;
}
