import { inspectAppLogs, isAttemptId, parseAppLogs, type AttemptReport } from "./app-logs.ts";
import { trackAttempt, type IncidentRow, type MonitorNotice } from "./monitor.ts";

type Outcome = { attemptId: string; code: AttemptReport["code"] | null; evidence: number[] };
type Checkpoint = { at: number } & (
  | (Outcome & { trigger: Extract<MonitorNotice, { kind: "diagnosis" }>["trigger"]; processedSeen?: true })
  | { trigger: "status_lookup_failed"; attemptId: string; historySearched: boolean }
);

function parseIncident(input: unknown): IncidentRow[] {
  if (!Array.isArray(input) || !input.length || input.length > 1024) {
    throw new TypeError("Expected 1 to 1024 incident rows.");
  }
  const rows: IncidentRow[] = [];
  for (let i = 0; i < input.length; i++) {
    const value: unknown = input[i];
    const invalid = () => new TypeError(`Invalid incident row at index ${i}.`);
    if (!value || typeof value !== "object" || Array.isArray(value)) throw invalid();
    // Take a plain copy before validation. Only allowlisted primitives reach a test file.
    const row: Record<string, unknown> = { ...value };
    if (Object.getOwnPropertySymbols(row).length) throw invalid();
    const { attemptId, kind, elapsedMs, historySearched } = row;
    if (!isAttemptId(attemptId)) throw invalid();
    if (kind === "status_lookup_failed") {
      if (Object.keys(row).length !== 4 || typeof elapsedMs !== "number" ||
          !Number.isFinite(elapsedMs) || elapsedMs < 0 || typeof historySearched !== "boolean") {
        throw invalid();
      }
      rows.push({ kind, attemptId, elapsedMs, historySearched });
    } else if (kind === "status_processed" || kind === "status_indeterminate") {
      if (Object.keys(row).length !== 2) throw invalid();
      rows.push({ kind, attemptId });
    } else {
      try { rows.push(parseAppLogs([row])[0]); } catch { throw invalid(); }
    }
  }
  return rows;
}

// Convert attempt-local citations to positions in the original mixed input.
// The monitor drops superseded polls, so go through each retained row's source.
function project(report: AttemptReport, sources: readonly number[], indices: number[]): Outcome {
  return {
    attemptId: report.attemptId,
    code: report.code,
    evidence: report.evidence.map(e => indices[sources[e.index]]),
  };
}

/** Replay arrival order, including quiet polls and transport failures. No RPC calls. */
export function replayIncident(input: unknown) {
  return replayRows(parseIncident(input));
}

function replayRows(rows: IncidentRow[]) {
  const notices: Checkpoint[] = [];
  // Monitor callbacks run synchronously at the current input position.
  let at = 0;
  function track(attemptId: string) {
    const indices: number[] = [];
    const { monitor, sources } = trackAttempt(attemptId, {
      onNotice(notice) {
        if (notice.kind === "diagnosis") {
          notices.push({
            at, trigger: notice.trigger, ...project(notice.report, sources, indices),
            ...(notice.processedSeen && { processedSeen: true as const }),
          });
        } else if (notice.kind === "status_lookup_failed") {
          notices.push({ at, trigger: notice.kind, attemptId: notice.attemptId, historySearched: notice.historySearched });
        }
      },
    });
    return { monitor, sources, indices };
  }

  const attempts = new Map<string, ReturnType<typeof track>>();
  for (; at < rows.length; at++) {
    const row = rows[at];
    const current = attempts.get(row.attemptId) ?? track(row.attemptId);
    attempts.set(row.attemptId, current);
    const { monitor, indices } = current;
    if ("kind" in row) {
      if (row.kind === "status_lookup_failed") monitor.statusLookupFailed(row.historySearched, row.elapsedMs);
      else if (row.kind === "status_processed") monitor.statusProcessed();
      else monitor.statusIndeterminate();
    } else {
      indices.push(at);
      if (!monitor.observe(row)) throw new RangeError("Incident exceeds the monitor's limit of 128 retained rows per attempt.");
    }
    if (monitor.deliveryErrors) throw new Error("Could not capture an incident notice.");
  }

  const outcomes: Outcome[] = [];
  for (const [attemptId, { monitor, sources, indices }] of attempts) {
    const [report] = inspectAppLogs(monitor.snapshot());
    outcomes.push(report ? project(report, sources, indices) : { attemptId, code: null, evidence: [] });
  }
  return { notices, outcomes };
}

function literal(rows: readonly unknown[]) {
  return rows.length ? "[\n" + rows.map(row => "  " + JSON.stringify(row)).join(",\n") + "\n]" : "[]";
}

/** Freeze a reviewable baseline. The test only computes the actual result when run. */
export function generateRegressionTest(input: unknown, target: "package" | "checkout" = "package"): string {
  const ids = new Map<string, string>();
  const rows = parseIncident(input).map(row => {
    const attemptId = ids.get(row.attemptId) ?? `attempt-${ids.size + 1}`;
    ids.set(row.attemptId, attemptId);
    return { ...row, attemptId };
  });
  const { notices, outcomes } = replayRows(rows);
  const sdk = target === "checkout" ? "./sdk.ts" : "@ktsourdi/firebell-replay";
  return `// Review the observations and expected behavior before committing this test.
// Each "at" and evidence index refers to a zero-based position in rows.
import assert from "node:assert/strict";
import test from "node:test";
import { replayIncident } from "${sdk}";

const rows = ${literal(rows)};

const expectedNotices = ${literal(notices)};
const expectedOutcomes = ${literal(outcomes)};

test("Firebell incident preserves intermediate notices and final outcomes", () => {
  const { notices, outcomes } = replayIncident(rows);
  assert.deepEqual(notices, expectedNotices);
  assert.deepEqual(outcomes, expectedOutcomes);
});
`;
}
