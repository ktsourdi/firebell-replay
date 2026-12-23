import { isAttemptId, type AppLog } from "./app-logs.ts";

// Structural types keep both Solana clients out of the SDK's runtime dependencies.
type Commitment = "processed" | "confirmed" | "finalized";
type Result<T> = { readonly value: T };
type Height = number | bigint;
type BlockhashLimit = { readonly lastValidBlockHeight: Height };
type Execution = { readonly err: string | object | null };
// Legacy web3.js makes confirmationStatus optional. Require its other status
// fields in that case so simulation and confirmTransaction results do not fit.
type Status = Execution & (
  | { readonly confirmationStatus: Commitment | null }
  | { readonly slot: number | bigint; readonly confirmations: number | bigint | null; readonly confirmationStatus?: Commitment | null }
);
type StatusBatch = readonly (Status | null)[];
type StatusResult = Result<StatusBatch | Status | null>;

// Connection.getSignatureStatus unwraps the list. Never guess which result
// in a batch belongs to this attempt, or mistake an empty list for a miss.
function singleStatus(value: StatusResult["value"]): Status | null | undefined {
  if (Array.isArray(value)) return value.length === 1 ? value[0] : undefined;
  if (value === null || (typeof value === "object" && "err" in value)) return value;
}

// Kit's response transformer can also return bigint inside InstructionError.
function unsigned(value: unknown, max = Number.MAX_SAFE_INTEGER): number | undefined {
  if (typeof value !== "number" && typeof value !== "bigint") return;
  const n = Number(value);
  if (Number.isSafeInteger(n) && n >= 0 && n <= max) return n;
}

function simulationResult(err: Execution["err"]) {
  if (err === null) return { event: "simulation_succeeded" } as const;
  if (typeof err === "object" && "InstructionError" in err) {
    const pair = err.InstructionError;
    if (Array.isArray(pair) && pair.length === 2) {
      const instructionIndex = unsigned(pair[0], 255);
      const customCode = unsigned(pair[1]?.Custom, 0xffffffff);
      if (instructionIndex !== undefined && customCode !== undefined) {
        return { event: "simulation_error", instructionIndex, customCode } as const;
      }
    }
  }
  return { event: "simulation_other_error" } as const;
}

/** Create one recorder per attempt. Keep the signature and its correlation in the app. */
export function createKitAttempt(attemptId: string, now = () => performance.now()) {
  if (!isAttemptId(attemptId)) throw new TypeError("Invalid attempt ID.");
  const start = now();
  const stamp = () => ({ attemptId, elapsedMs: now() - start });
  const logs: AppLog[] = [];

  return {
    ...rpcRecorder(stamp, log => logs.push(log)),
    snapshot(): readonly AppLog[] {
      return logs.map(log => ({ ...log }));
    },
  };
}

/** Internal adapter shared by snapshot recording and live monitoring. */
export function rpcRecorder(
  stamp: () => { attemptId: string; elapsedMs: number },
  record: (log: AppLog) => void,
  onUnconfirmed?: (kind: "status_processed" | "status_indeterminate") => void,
) {
  return {
    simulation({ value: { err } }: Result<Execution>) {
      if (typeof err !== "object" && typeof err !== "string") return;
      record({ ...stamp(), ...simulationResult(err) });
    },
    sendSkipped() {
      record({ ...stamp(), event: "send_skipped" });
    },
    /** The app attempted the send and got no usable answer. It may have been sent. */
    sendUncertain() {
      record({ ...stamp(), event: "send_uncertain" });
    },
    /** The RPC answered the send with an explicit error. Never pass the error itself. */
    sendRejected() {
      record({ ...stamp(), event: "send_rejected" });
    },
    blockhash(result: BlockhashLimit | Result<BlockhashLimit>) {
      const value = "value" in result ? result.value : result;
      const lastValidBlockHeight = unsigned(value.lastValidBlockHeight);
      if (lastValidBlockHeight === undefined) return;
      record({ ...stamp(), event: "blockhash_observed", lastValidBlockHeight });
    },
    rpcAccepted() {
      record({ ...stamp(), event: "rpc_accepted" });
    },
    deadlineReached() {
      record({ ...stamp(), event: "deadline_reached" });
    },
    blockHeight(value: Height, commitment: Commitment) {
      const height = unsigned(value);
      if (commitment !== "finalized" || height === undefined) return;
      record({ ...stamp(), event: "finalized_height", height });
    },
    signatureStatus({ value }: StatusResult, searchTransactionHistory: boolean) {
      const status = singleStatus(value);
      if (status === null) {
        if (typeof searchTransactionHistory !== "boolean") return;
        record({ ...stamp(), event: "status_missing", historySearched: searchTransactionHistory });
        return;
      }
      if (!status || (status.err !== null && typeof status.err !== "string" && typeof status.err !== "object")) return;
      if (status.confirmationStatus === "processed") {
        onUnconfirmed?.("status_processed");
      } else if (status.confirmationStatus === null ||
                 (status.confirmationStatus === undefined && "slot" in status && "confirmations" in status)) {
        onUnconfirmed?.("status_indeterminate");
      } else if (status.confirmationStatus === "confirmed" || status.confirmationStatus === "finalized") {
        record({ ...stamp(), event: "confirmed", execution: status.err === null ? "success" : "error" });
      }
    },
  };
}
