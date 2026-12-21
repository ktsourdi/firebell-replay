type Commitment = "processed" | "confirmed" | "finalized";
type InstructionError = { InstructionError: readonly [number, { Custom: number }] };

// Each list describes one attempt with one recent blockhash, in observation order.
// The caller associates the status lookups with that attempt's signature.
export type Observation =
  | { kind: "simulateTransaction"; err: InstructionError | "other" | null }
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

export type Finding = {
  diagnosis: Diagnosis;
  /** Internal signal for observers. It is separate from the v1 report. */
  conflict?: true;
  /** Zero-based positions in the ordered observations that explain this conclusion. */
  evidence: number[];
  nextCheck: string | null;
};

function unresolved(detail: string, evidence: number[], nextCheck: string): Finding {
  return { diagnosis: { code: "unknown", title: "Outcome unknown", detail }, evidence, nextCheck };
}

function conflict(detail: string, ...evidence: number[]): Finding {
  return { ...unresolved(detail, evidence, "Check the attempt ID and separate retries before replaying."), conflict: true };
}

export function investigate(events: readonly Observation[]): Finding {
  let simulation: { index: number; detail: string; custom: boolean } | undefined;
  let skipped: { index: number; error: typeof simulation } | undefined;
  let submitted: number | undefined;
  let timeout: number | undefined;
  let bound: { index: number; height: number } | undefined;
  let finalized: { index: number; height: number } | undefined;
  let historyMiss: number | undefined;
  let execution: { index: number; success: boolean } | undefined;

  for (const [index, event] of events.entries()) {
    switch (event.kind) {
      case "simulateTransaction": {
        if (event.err === null) simulation = undefined;
        else if (event.err === "other") {
          simulation = { index, detail: "Simulation reported an error.", custom: false };
        } else {
          const [instruction, reason] = event.err.InstructionError;
          simulation = { index, detail: `Instruction ${instruction} returned Custom ${reason.Custom}.`, custom: true };
        }
        break;
      }
      case "sendSkipped":
        skipped ??= { index, error: simulation };
        break;
      case "getLatestBlockhash":
        if (bound && bound.height !== event.lastValidBlockHeight) {
          return conflict("The blockhash limits conflict. Check the attempt ID.", bound.index, index);
        }
        if (submitted === undefined) bound ??= { index, height: event.lastValidBlockHeight };
        break;
      case "sendTransaction":
        submitted ??= index;
        break;
      case "getBlockHeight":
        if (submitted === undefined || !bound || event.commitment !== "finalized") break;
        // Keep the strongest observation up to the first height proving expiry.
        // A lookup made before this observation cannot describe what happened after it.
        if (finalized && (finalized.height > bound.height || event.blockHeight <= finalized.height)) break;
        finalized = { index, height: event.blockHeight };
        historyMiss = undefined;
        break;
      case "getSignatureStatuses": {
        const status = event.status;
        if (status?.confirmationStatus === "confirmed" || status?.confirmationStatus === "finalized") {
          const success = status.err === null;
          if (execution && execution.success !== success) {
            return conflict("The execution records conflict. Check the attempt ID.", execution.index, index);
          }
          execution ??= { index, success };
        }
        if (finalized && event.searchTransactionHistory && status === null) historyMiss ??= index;
        break;
      }
      case "timeout":
        timeout ??= index;
        break;
    }
  }

  const sentOrExecuted = submitted ?? execution?.index;
  if (skipped && sentOrExecuted !== undefined) {
    return conflict("The send records conflict. Check the attempt ID.", skipped.index, sentOrExecuted);
  }
  if (execution) {
    return {
      diagnosis: execution.success
        ? { code: "confirmed", title: "Confirmed", detail: "The chain reported successful execution." }
        : { code: "executed_with_error", title: "Executed with error", detail: "The chain reported an execution error." },
      evidence: [execution.index],
      nextCheck: execution.success ? null : "Inspect the recorded execution error in the app.",
    };
  }
  if (skipped) {
    const { error, index } = skipped;
    return {
      diagnosis: {
        code: "send_skipped",
        title: error ? "Send skipped after simulation error" : "Send skipped",
        detail: error ? `${error.detail} The app explicitly skipped send.` : "The app explicitly skipped send.",
      },
      evidence: error ? [error.index, index] : [index],
      nextCheck: error?.custom ? "Look up the custom error in the program for this instruction." : null,
    };
  }
  const checkStatus = "Look for a confirmed or finalized status for this attempt.";
  if (finalized && bound && submitted !== undefined) {
    const evidence = [bound.index, submitted, finalized.index];
    if (historyMiss !== undefined) evidence.push(historyMiss);
    if (finalized.height <= bound.height) {
      const relation = finalized.height === bound.height ? "equaled" : "was below";
      const comparison = `Finalized block height ${finalized.height} ${relation} the last valid height of ${bound.height}.`;
      const lookup = historyMiss !== undefined ? " A subsequent history lookup found no confirmation." : "";
      return unresolved(`${comparison} Expiry is unproven.${lookup} Execution remains unknown.`, evidence, checkStatus);
    }
    const detail = `Finalized block height ${finalized.height} exceeded ${bound.height}.`;
    return {
      diagnosis: {
        code: "window_closed",
        title: "Validity window closed",
        detail: historyMiss !== undefined
          ? `${detail} No confirmation observed in the subsequent history lookup.`
          : `${detail} A subsequent history lookup is needed to check the outcome.`,
      },
      evidence,
      nextCheck: historyMiss !== undefined
        ? "Reconcile the app's recorded state before considering a retry. Execution remains unknown."
        : "Check for a later status observation with transaction history enabled.",
    };
  }
  if (timeout !== undefined) {
    return unresolved("The app stopped waiting. The chain outcome is unresolved.",
      submitted === undefined ? [timeout] : [submitted, timeout],
      submitted === undefined ? "Check whether the app submitted this attempt." : checkStatus);
  }
  if (submitted !== undefined) {
    return unresolved("The RPC returned a signature. Confirmation remains unknown.", [submitted], checkStatus);
  }
  if (simulation) {
    return unresolved(`${simulation.detail} The app's send decision is missing.`, [simulation.index],
      "Look for an explicit send or skip decision in the app.");
  }
  return unresolved("There is insufficient evidence to determine the outcome.", [],
    "Identify the app's send decision and any matching status observations.");
}

export function diagnose(events: readonly Observation[]): Diagnosis {
  return investigate(events).diagnosis;
}
