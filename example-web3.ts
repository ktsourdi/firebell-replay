import { createAttemptMonitor, inspectAppLogs, type AppLog } from "./sdk.ts";

// This sample app owns the label on a single submission attempt.
// A closed window changes what to check, without proving execution failed.
export function attemptLabel(rows: readonly AppLog[]) {
  const reports = inspectAppLogs(rows);
  if (reports.length > 1) throw Error("Render each attempt separately.");
  const report = reports[0];
  switch (report?.code) {
    case "confirmed": return "Confirmed";
    case "executed_with_error": return "Execution error";
    case "send_skipped": return "Not sent";
    case "window_closed":
      return report.evidence.some(row => row.event === "status_missing") ? "Reconcile attempt" : "Check history";
    default: return "Checking status";
  }
}

if (import.meta.main) {
  // Synthetic Connection responses, no client installation or network needed.
  const attempt = createAttemptMonitor("swap", {
    onNotice(notice) {
      const trigger = notice.kind === "diagnosis" ? notice.trigger : notice.kind;
      console.log(trigger, "·", attemptLabel(attempt.snapshot()));
    },
  });
  attempt.blockhash({ lastValidBlockHeight: 20 });
  attempt.rpcAccepted();
  attempt.deadlineReached();
  attempt.blockHeight(21, "finalized");
  const history = true;
  await attempt.watchStatus(Promise.resolve({ value: null }), history);
  attempt.signatureStatus({ value: { confirmationStatus: "confirmed", err: null } }, history);
}
