type Commitment = "processed" | "confirmed" | "finalized";
type InstructionError = { InstructionError: readonly [number, { Custom: number }] };

// Each list describes one attempt with one recent blockhash, in observation order.
// The caller associates the status lookups with that attempt's signature.
export type Observation =
  | { kind: "simulateTransaction"; err: InstructionError | null }
  | { kind: "sendSkipped" }
  | { kind: "getLatestBlockhash"; lastValidBlockHeight: number }
  | { kind: "sendTransaction"; signatureReturned: true }
  | { kind: "getBlockHeight"; commitment: Commitment; blockHeight: number }
  | {
      kind: "getSignatureStatuses";
      searchTransactionHistory: boolean;
      status: { confirmationStatus: Commitment | null; err: null | string | object } | null;
    }
  | { kind: "timeout" };

export const fixtures = {
  simulation: [
    { kind: "simulateTransaction", err: { InstructionError: [2, { Custom: 6001 }] } },
    { kind: "sendSkipped" },
  ],
  expiry: [
    { kind: "getLatestBlockhash", lastValidBlockHeight: 312450 },
    { kind: "sendTransaction", signatureReturned: true },
    { kind: "getBlockHeight", commitment: "finalized", blockHeight: 312451 },
    { kind: "getSignatureStatuses", searchTransactionHistory: true, status: null },
  ],
} as const satisfies Record<string, readonly Observation[]>;

export type Diagnosis = {
  code: "send_skipped" | "window_closed" | "confirmed" | "executed_with_error" | "unknown";
  title: string;
  detail: string;
};

function unknown(detail: string): Diagnosis {
  return { code: "unknown", title: "Outcome unknown", detail };
}

export function diagnose(events: readonly Observation[]): Diagnosis {
  let simulation = "";
  let skipped: string | undefined;
  let submitted = false;
  let timedOut = false;
  let limit: number | undefined;
  let closure: string | undefined;
  let historyMiss = false;
  let execution: "success" | "error" | undefined;

  for (const event of events) {
    switch (event.kind) {
      case "simulateTransaction": {
        const error = event.err?.InstructionError;
        simulation = error ? `Instruction ${error[0]} returned Custom ${error[1].Custom}.` : "";
        break;
      }
      case "sendSkipped":
        skipped = simulation;
        break;
      case "getLatestBlockhash":
        if (!submitted) limit = event.lastValidBlockHeight;
        break;
      case "sendTransaction":
        submitted = true;
        break;
      case "getBlockHeight":
        if (submitted && event.commitment === "finalized" && limit !== undefined && event.blockHeight > limit) {
          closure ??= `Finalized block height ${event.blockHeight} exceeded ${limit}.`;
        }
        break;
      case "getSignatureStatuses": {
        const status = event.status;
        if (status?.confirmationStatus === "confirmed" || status?.confirmationStatus === "finalized") {
          const observed = status.err === null ? "success" : "error";
          if (execution && execution !== observed) {
            return unknown("The execution records conflict. Check the attempt ID.");
          }
          execution = observed;
        }
        if (closure && event.searchTransactionHistory && status === null) historyMiss = true;
        break;
      }
      case "timeout":
        timedOut = true;
        break;
    }
  }

  if (skipped !== undefined && (submitted || execution)) {
    return unknown("The send records conflict. Check the attempt ID.");
  }
  if (execution) {
    return execution === "success"
      ? { code: "confirmed", title: "Confirmed", detail: "The chain reported successful execution." }
      : { code: "executed_with_error", title: "Executed with error", detail: "The chain reported an execution error." };
  }
  if (skipped !== undefined) {
    return {
      code: "send_skipped",
      title: skipped ? "Send skipped after simulation error" : "Send skipped",
      detail: skipped ? `${skipped} The app explicitly skipped send.` : "The app explicitly skipped send.",
    };
  }
  if (closure) {
    return {
      code: "window_closed",
      title: "Validity window closed",
      detail: historyMiss
        ? `${closure} No confirmation observed in the subsequent history lookup.`
        : `${closure} A subsequent history lookup is needed to check the outcome.`,
    };
  }
  if (timedOut) return unknown("The app stopped waiting. The chain outcome is unresolved.");
  if (submitted) return unknown("The RPC returned a signature. Confirmation remains unknown.");
  if (simulation) return unknown(`${simulation} The app's send decision is missing.`);
  return unknown("There is insufficient evidence to determine the outcome.");
}
