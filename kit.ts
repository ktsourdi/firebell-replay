import { isAttemptId, type AppLog } from "./app-logs.ts";

// Only the fields used from Kit's decoded .send() results.
type Commitment = "processed" | "confirmed" | "finalized";
type Result<T> = { readonly value: T };
type Execution = { readonly err: string | object | null };
type Status = Execution & { readonly confirmationStatus: Commitment | null };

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
    simulation({ value: { err } }: Result<Execution>) {
      if (typeof err !== "object" && typeof err !== "string") return;
      logs.push({ ...stamp(), ...simulationResult(err) });
    },
    sendSkipped() {
      logs.push({ ...stamp(), event: "send_skipped" });
    },
    blockhash({ value }: Result<{ readonly lastValidBlockHeight: bigint }>) {
      const lastValidBlockHeight = unsigned(value.lastValidBlockHeight);
      if (lastValidBlockHeight === undefined) return;
      logs.push({ ...stamp(), event: "blockhash_observed", lastValidBlockHeight });
    },
    rpcAccepted() {
      logs.push({ ...stamp(), event: "rpc_accepted" });
    },
    deadlineReached() {
      logs.push({ ...stamp(), event: "deadline_reached" });
    },
    blockHeight(value: bigint, commitment: Commitment) {
      const height = unsigned(value);
      if (commitment !== "finalized" || height === undefined) return;
      logs.push({ ...stamp(), event: "finalized_height", height });
    },
    signatureStatus({ value }: Result<readonly (Status | null)[]>, searchTransactionHistory: boolean) {
      // Only a lookup for this one signature can be correlated here.
      if (value.length !== 1) return;
      const status = value[0];
      if (status === null) {
        if (typeof searchTransactionHistory !== "boolean") return;
        logs.push({ ...stamp(), event: "status_missing", historySearched: searchTransactionHistory });
      } else if (status?.confirmationStatus === "confirmed" || status?.confirmationStatus === "finalized") {
        if (status.err !== null && typeof status.err !== "string" && typeof status.err !== "object") return;
        logs.push({ ...stamp(), event: "confirmed", execution: status.err === null ? "success" : "error" });
      }
    },
    snapshot(): readonly AppLog[] {
      return logs.map(log => ({ ...log }));
    },
  };
}
