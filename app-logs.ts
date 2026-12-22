import { investigate, type Diagnosis, type Observation } from "./evidence.ts";

type LogFields = { readonly attemptId: string; readonly elapsedMs: number };

/**
 * An allowlisted record emitted by the application after observing an event.
 * Use an opaque local ID per send attempt and one elapsed-time clock.
 */
export type AppLog = LogFields & (
  | { readonly event: "simulation_error"; readonly instructionIndex: number; readonly customCode: number }
  | { readonly event: "simulation_succeeded" | "simulation_other_error" }
  | { readonly event: "send_skipped" | "send_uncertain" | "send_rejected" }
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

// A short local ID or a hyphenated UUID. Keep the gap in between, since it
// rejects Solana addresses (32 to 44 characters) and signatures.
export function isAttemptId(value: unknown): value is string {
  return typeof value === "string" &&
    /^(?:[A-Za-z0-9_-]{1,31}|[0-9A-Fa-f]{8}(?:-[0-9A-Fa-f]{4}){3}-[0-9A-Fa-f]{12})$/.test(value);
}

function isAppLog(value: unknown): value is AppLog {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const row = value as Record<string, unknown>;
  const keys = Object.keys(row);
  const fields = (...extra: string[]) =>
    keys.length === 3 + extra.length &&
    ["attemptId", "elapsedMs", "event", ...extra].every(key => keys.includes(key));
  if (!isAttemptId(row.attemptId) ||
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
    case "simulation_succeeded":
    case "simulation_other_error":
    case "send_skipped":
    case "send_uncertain":
    case "send_rejected":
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
    case "simulation_succeeded":
      return { kind: "simulateTransaction", err: null };
    case "simulation_other_error":
      return { kind: "simulateTransaction", err: "other" };
    case "send_skipped":
      return { kind: "sendSkipped" };
    case "send_uncertain":
      return { kind: "sendUncertain" };
    case "send_rejected":
      return { kind: "sendRejected" };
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

export type AttemptReport = Diagnosis & {
  attemptId: string;
  evidence: { index: number; elapsedMs: number; event: AppLog["event"] }[];
  nextCheck: string | null;
};

/** Cite original array positions even when attempts are interleaved or arrive late. */
export function inspectAppLogs(input: unknown): AttemptReport[] {
  return inspectFindings(input).map(({ report }) => report);
}

/** Shared classification for replay and live monitoring, including internal conflict state. */
export function inspectFindings(input: unknown) {
  const attempts = new Map<string, { log: AppLog; index: number }[]>();
  for (const [index, log] of parseAppLogs(input).entries()) {
    const attempt = attempts.get(log.attemptId);
    if (attempt) {
      attempt.push({ log, index });
    } else {
      attempts.set(log.attemptId, [{ log, index }]);
    }
  }

  return Array.from(attempts, ([attemptId, attempt]) => {
    attempt.sort((a, b) => a.log.elapsedMs - b.log.elapsedMs);
    const { diagnosis, evidence, nextCheck, conflict } = investigate(attempt.map(({ log }) => toObservation(log)));
    const citations = evidence.sort((a, b) => a - b).map(position => {
      const { index, log: { elapsedMs, event } } = attempt[position];
      return { index, elapsedMs, event };
    });
    const report: AttemptReport = { attemptId, ...diagnosis, evidence: citations, nextCheck };
    return { report, conflict: conflict === true };
  });
}

/** Diagnose interleaved attempts independently. Input order breaks timestamp ties. */
export function diagnoseAppLogs(logs: readonly AppLog[]): Map<string, Diagnosis> {
  return new Map(inspectAppLogs(logs).map(({ attemptId, code, title, detail }) =>
    [attemptId, { code, title, detail }]));
}
