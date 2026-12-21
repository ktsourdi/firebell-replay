import {
  inspectFindings, isAttemptId, parseAppLogs, type AppLog, type AttemptReport,
} from "./app-logs.ts";
import { kitRecorder } from "./kit.ts";

type Trigger = Exclude<AttemptReport["code"], "unknown"> | "deadline_reached" | "conflict" | "history_miss";

export type MonitorNotice =
  | { kind: "diagnosis"; trigger: Trigger; report: AttemptReport }
  | { kind: "status_lookup_failed"; attemptId: string; elapsedMs: number; historySearched: boolean }
  | { kind: "capacity_reached"; attemptId: string; maxEvents: number };

/** Inputs for reproducing a monitor session. Only AppLog records belong in v1. */
export type IncidentRow =
  | AppLog
  | Extract<MonitorNotice, { kind: "status_lookup_failed" }>
  | { kind: "status_processed"; attemptId: string };

export type MonitorOptions = {
  onNotice: (notice: MonitorNotice) => unknown;
  onObservation?: (row: IncidentRow) => unknown;
  maxEvents?: number;
  now?: () => number;
};

// Keep normal progress quiet. A post-expiry miss changes the next check even
// though the v1 diagnosis code stays window_closed.
function triggerFor(report: AttemptReport, conflict: boolean, timedOut: boolean): Trigger | undefined {
  if (conflict) return "conflict";
  if (report.code === "unknown") return timedOut ? "deadline_reached" : undefined;
  if (report.code === "window_closed" && report.evidence.some(e => e.event === "status_missing")) {
    return "history_miss";
  }
  return report.code;
}

/** One bounded, in-memory observer per submission attempt. No polling or network calls. */
export function createAttemptMonitor(attemptId: string, options: MonitorOptions) {
  if (!isAttemptId(attemptId)) throw new TypeError("Invalid attempt ID.");
  const { onNotice, onObservation, maxEvents = 128, now = () => performance.now() } = options;
  if (typeof onNotice !== "function") throw new TypeError("Expected a notice handler.");
  if (onObservation !== undefined && typeof onObservation !== "function") {
    throw new TypeError("Expected an observation handler.");
  }
  if (!Number.isSafeInteger(maxEvents) || maxEvents < 1) throw new RangeError("Invalid event limit.");
  const start = now();
  const elapsed = () => now() - start;
  const logs: AppLog[] = [];
  let stopped = false;
  let timedOut = false;
  let previous: { trigger: Trigger; advice: string | null } | undefined;
  let failure: { elapsedMs: number; historySearched: boolean } | undefined;
  let deliveryErrors = 0;
  let observationErrors = 0;
  let capturing = false;

  // A broken logging sink must never mask a transaction result or RPC error.
  function deliver<T>(handler: (value: T) => unknown, value: T) {
    try {
      const result = handler(value);
      if (result != null) void Promise.resolve(result).catch(() => { deliveryErrors++; });
    } catch {
      deliveryErrors++;
    }
  }

  function emit(notice: MonitorNotice) {
    deliver(onNotice, notice);
  }

  // A capture callback must not feed another event into this unfinished step.
  function capture(row: IncidentRow) {
    if (!onObservation) return;
    capturing = true;
    try { deliver(onObservation, { ...row }); } finally { capturing = false; }
  }

  function canRecord() {
    if (capturing) throw new Error("Cannot record during observation capture.");
    return !stopped;
  }

  function observe(input: AppLog) {
    if (!canRecord()) return false;
    const row = { ...input };
    if (Object.getOwnPropertySymbols(row).length) throw new TypeError("Invalid app log.");
    parseAppLogs([row]);
    if (row.attemptId !== attemptId) throw new TypeError("Mismatched attempt ID.");
    if (logs.length >= maxEvents) {
      // Never evict the earlier evidence and silently renumber citations.
      stopped = true;
      emit({ kind: "capacity_reached", attemptId, maxEvents });
      return false;
    }

    logs.push(row);
    capture(row);
    if (row.event === "deadline_reached") timedOut = true;
    if ((row.event === "status_missing" || row.event === "confirmed") &&
        failure && row.elapsedMs >= failure.elapsedMs) failure = undefined;
    const [{ report, conflict }] = inspectFindings(logs);
    const trigger = triggerFor(report, conflict, timedOut);
    // A delayed send or simulation can change the advice for the same trigger.
    // While waiting, changing heights alone should not generate fresh alerts.
    const advice = trigger === "deadline_reached" ? report.nextCheck : report.detail;
    if (trigger && (trigger !== previous?.trigger || advice !== previous.advice)) {
      previous = { trigger, advice };
      emit({ kind: "diagnosis", trigger, report });
    }
    return true;
  }

  function statusLookupFailed(historySearched: boolean, elapsedMs = elapsed()) {
    if (!canRecord()) return;
    if (typeof historySearched !== "boolean" || !Number.isFinite(elapsedMs) || elapsedMs < 0) {
      throw new TypeError("Invalid lookup observation.");
    }
    capture({ kind: "status_lookup_failed", attemptId, elapsedMs, historySearched });
    if (failure && elapsedMs < failure.elapsedMs) return;
    const repeated = failure?.historySearched === historySearched;
    failure = { historySearched, elapsedMs };
    if (!repeated) emit({ kind: "status_lookup_failed", attemptId, elapsedMs, historySearched });
  }

  const kit = kitRecorder(() => ({ attemptId, elapsedMs: elapsed() }), observe);
  type StatusResult = Parameters<typeof kit.signatureStatus>[0];

  // Processed clears a failure streak but supplies no confirmation evidence.
  function statusProcessed() {
    if (!canRecord()) return;
    failure = undefined;
    capture({ kind: "status_processed", attemptId });
  }

  function signatureStatus(result: StatusResult, historySearched: boolean) {
    if (result.value.length === 1 && result.value[0]?.confirmationStatus === "processed") {
      statusProcessed();
      return;
    }
    kit.signatureStatus(result, historySearched);
  }

  function safelyObserve(record: () => void) {
    try { record(); } catch { observationErrors++; }
  }

  // Observe the application's existing promise exactly once. Never submit,
  // retry, or pass its rejection reason into the diagnostics channel.
  async function watchStatus<T extends StatusResult>(pending: Promise<T>, historySearched: boolean): Promise<T> {
    let result: T;
    try {
      result = await pending;
    } catch (error) {
      safelyObserve(() => statusLookupFailed(historySearched));
      throw error;
    }
    safelyObserve(() => signatureStatus(result, historySearched));
    return result;
  }

  return {
    ...kit, signatureStatus, observe, watchStatus, statusLookupFailed, statusProcessed,
    snapshot(): readonly AppLog[] { return logs.map(log => ({ ...log })); },
    get stopped() { return stopped; },
    get deliveryErrors() { return deliveryErrors; },
    get observationErrors() { return observationErrors; },
  } as const;
}

/** Minimal attributes for the host's span.addEvent. Never include IDs or free text. */
export function toSpanEvent(notice: MonitorNotice) {
  const attributes: Record<string, string | boolean | number> = {};
  if (notice.kind === "diagnosis") {
    attributes["firebell.code"] = notice.report.code;
    attributes["firebell.trigger"] = notice.trigger;
    attributes["firebell.evidence_count"] = notice.report.evidence.length;
  } else if (notice.kind === "status_lookup_failed") {
    attributes["firebell.history_searched"] = notice.historySearched;
  } else {
    attributes["firebell.max_events"] = notice.maxEvents;
  }
  return { name: "firebell." + notice.kind, attributes };
}
