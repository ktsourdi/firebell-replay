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

  for (const log of logs) {
    if (!log.attemptId.trim() || !Number.isFinite(log.elapsedMs) || log.elapsedMs < 0) {
      throw new TypeError("Each log needs an attempt ID and a finite, nonnegative elapsed time.");
    }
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
