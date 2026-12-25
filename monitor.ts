import {
  inspectFindings, isAttemptId, parseAppLogs, type AppLog, type AttemptReport,
} from "./app-logs.ts";
import { rpcRecorder } from "./kit.ts";

type Trigger = Exclude<AttemptReport["code"], "unknown"> | "deadline_reached" | "conflict" | "history_miss";

export type MonitorNotice =
  | {
      kind: "diagnosis"; trigger: Trigger; report: AttemptReport;
      /** The window closed, but a status lookup reported this signature as processed. */
      processedSeen?: true;
    }
  | { kind: "status_lookup_failed"; attemptId: string; elapsedMs: number; historySearched: boolean }
  | { kind: "capacity_reached"; attemptId: string; maxEvents: number };

/** Inputs for reproducing a monitor session. Only AppLog records belong in the JSON input. */
export type IncidentRow =
  | AppLog
  | Extract<MonitorNotice, { kind: "status_lookup_failed" }>
  | { kind: "status_processed"; attemptId: string }
  | { kind: "status_indeterminate"; attemptId: string };

export type MonitorOptions = {
  onNotice: (notice: MonitorNotice) => unknown;
  onObservation?: (row: IncidentRow) => unknown;
  maxEvents?: number;
  now?: () => number;
};

// Keep normal progress quiet. A post-expiry miss changes the next check even
// though the diagnosis code stays window_closed.
function triggerFor(report: AttemptReport, conflict: boolean, timedOut: boolean): Trigger | undefined {
  if (conflict) return "conflict";
  if (report.code === "unknown") return timedOut ? "deadline_reached" : undefined;
  if (report.code === "window_closed" && report.evidence.some(e => e.event === "status_missing")) {
    return "history_miss";
  }
  return report.code;
}

// A processed status is not execution evidence, yet a null answer after it can
// come from an RPC node that is behind. The report alone would lose that.
function withSighting(report: AttemptReport): AttemptReport {
  const missed = report.evidence.some(e => e.event === "status_missing");
  return {
    ...report,
    detail: report.detail + " A status lookup reported this signature as processed.",
    nextCheck: missed
      ? "Repeat the history lookup through another RPC before considering a retry. Execution remains unknown."
      : report.nextCheck,
  };
}

// Polling repeats these observations. Each key keeps one row until it is settled.
function pollKey(row: AppLog) {
  if (row.event === "finalized_height") return row.event;
  if (row.event === "status_missing") return `${row.event}:${row.historySearched}`;
}

// The highest height is the strongest expiry evidence. For misses only the
// latest can follow a height that proves closure.
function supersedes(next: AppLog, kept: AppLog) {
  if (next.event === "finalized_height" && kept.event === "finalized_height") return next.height > kept.height;
  return next.elapsedMs >= kept.elapsedMs;
}

/** One bounded, in-memory observer per submission attempt. No polling or network calls. */
export function createAttemptMonitor(attemptId: string, options: MonitorOptions) {
  return trackAttempt(attemptId, options).monitor;
}

/** Internal. Also maps each retained row to its position among all accepted rows. */
export function trackAttempt(attemptId: string, options: MonitorOptions) {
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
  const sources: number[] = [];
  // Unsettled polling rows at the end of logs. No emitted notice cites them,
  // so replacing one cannot move earlier evidence.
  const polls = new Map<string, AppLog>();
  let accepted = 0;
  let stopped = false;
  let timedOut = false;
  let processedSeen = false;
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

  // Returns false only when a row that must be kept does not fit.
  function retain(row: AppLog) {
    const key = pollKey(row);
    const kept = key === undefined ? undefined : polls.get(key);
    if (kept && !supersedes(row, kept)) {
      accepted++;
      return true;
    }
    if (kept) {
      const index = logs.lastIndexOf(kept);
      logs.splice(index, 1);
      sources.splice(index, 1);
    } else if (logs.length >= maxEvents) {
      return false;
    }
    logs.push(row);
    sources.push(accepted++);
    if (key === undefined) polls.clear();
    else polls.set(key, row);
    return true;
  }

  function observe(input: AppLog) {
    if (!canRecord()) return false;
    const row = { ...input };
    if (Object.getOwnPropertySymbols(row).length) throw new TypeError("Invalid app log.");
    parseAppLogs([row]);
    if (row.attemptId !== attemptId) throw new TypeError("Mismatched attempt ID.");
    if (!retain(row)) {
      // Never evict the earlier evidence and silently renumber citations.
      stopped = true;
      emit({ kind: "capacity_reached", attemptId, maxEvents });
      return false;
    }

    capture(row);
    if (row.event === "deadline_reached") timedOut = true;
    if ((row.event === "status_missing" || row.event === "confirmed") &&
        failure && row.elapsedMs >= failure.elapsedMs) failure = undefined;
    diagnose();
    return true;
  }

  function diagnose() {
    const [{ report: finding, conflict }] = inspectFindings(logs);
    const sighted = processedSeen && finding.code === "window_closed";
    const report = sighted ? withSighting(finding) : finding;
    const trigger = triggerFor(report, conflict, timedOut);
    // A delayed send or simulation can change the advice for the same trigger.
    // While waiting, changing heights alone should not generate fresh alerts.
    const advice = trigger === "deadline_reached" ? report.nextCheck : report.detail;
    if (trigger && (trigger !== previous?.trigger || advice !== previous.advice)) {
      previous = { trigger, advice };
      polls.clear(); // This report may cite them. Keep their positions.
      emit({ kind: "diagnosis", trigger, report, ...(sighted && { processedSeen: true as const }) });
    }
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

  const recorder = rpcRecorder(() => ({ attemptId, elapsedMs: elapsed() }), observe, statusUnconfirmed);
  type StatusResult = Parameters<typeof recorder.signatureStatus>[0];

  // A response can end a transport failure streak without resolving execution.
  function statusUnconfirmed(kind: "status_processed" | "status_indeterminate") {
    if (!canRecord()) return;
    failure = undefined;
    capture({ kind, attemptId });
    if (kind === "status_indeterminate" || processedSeen) return;
    processedSeen = true;
    if (logs.length) diagnose();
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
    safelyObserve(() => recorder.signatureStatus(result, historySearched));
    return result;
  }

  const monitor = {
    ...recorder, observe, watchStatus, statusLookupFailed,
    statusProcessed() { statusUnconfirmed("status_processed"); },
    statusIndeterminate() { statusUnconfirmed("status_indeterminate"); },
    snapshot(): readonly AppLog[] { return logs.map(log => ({ ...log })); },
    get stopped() { return stopped; },
    get deliveryErrors() { return deliveryErrors; },
    get observationErrors() { return observationErrors; },
  } as const;
  return { monitor, sources: sources as readonly number[] };
}

/** Minimal attributes for the host's span.addEvent. Never include IDs or free text. */
export function toSpanEvent(notice: MonitorNotice) {
  const attributes: Record<string, string | boolean | number> = {};
  if (notice.kind === "diagnosis") {
    attributes["firebell.code"] = notice.report.code;
    attributes["firebell.trigger"] = notice.trigger;
    attributes["firebell.evidence_count"] = notice.report.evidence.length;
    if (notice.processedSeen) attributes["firebell.processed_seen"] = true;
  } else if (notice.kind === "status_lookup_failed") {
    attributes["firebell.history_searched"] = notice.historySearched;
  } else {
    attributes["firebell.max_events"] = notice.maxEvents;
  }
  return { name: "firebell." + notice.kind, attributes };
}
