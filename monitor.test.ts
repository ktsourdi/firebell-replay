import assert from "node:assert/strict";
import test from "node:test";
import {
  createAttemptMonitor, inspectAppLogs, replayReport, toSpanEvent,
  type AppLog, type MonitorNotice,
} from "./sdk.ts";
import { exampleEvents, monitorAction } from "./example-monitor.ts";

function setup(maxEvents = 128) {
  const notices: MonitorNotice[] = [];
  const monitor = createAttemptMonitor("A", { now: () => 0, onNotice: n => notices.push(n), maxEvents });
  return { monitor, notices };
}

const labels = (notices: MonitorNotice[]) => notices.map(n => n.kind === "diagnosis" ? n.trigger : n.kind);

test("two attempts, a stale history miss and a transport error stay distinct", () => {
  const notices: MonitorNotice[] = [];
  const { attempts, record } = monitorAction(n => notices.push(n));
  for (const row of exampleEvents) {
    const before = notices.length;
    record(row);
    const notice = notices[before];
    if (notice?.kind === "diagnosis") {
      assert.deepEqual(notice.report, inspectAppLogs(attempts[row.attempt].snapshot())[0]);
    }
  }
  assert.deepEqual(labels(notices), ["deadline_reached", "confirmed", "window_closed", "status_lookup_failed"]);
  assert.deepEqual(notices[3], { kind: "status_lookup_failed", attemptId: "A", elapsedMs: 65000, historySearched: true });
  assert.equal(attempts.A.snapshot().length, 5);
  assert.equal(attempts.B.snapshot().length, 3);
  assert.throws(() => replayReport([notices[3]]), TypeError);
  const closed = replayReport(attempts.A.snapshot()).attempts[0];
  assert.deepEqual(closed.evidence.map(e => e.index), [0, 1, 3]);
  const saved = attempts.B.snapshot();
  record({ attempt: "A", ms: 67000, kind: "confirmed_ok" });
  assert.equal(labels(notices).at(-1), "confirmed");
  assert.deepEqual(attempts.B.snapshot(), saved);
});

test("normal progress and duplicates are quiet, a later history miss changes advice", () => {
  const { monitor: a, notices } = setup();
  a.blockhash({ value: { lastValidBlockHeight: 20n } });
  a.rpcAccepted();
  a.blockHeight(20n, "finalized");
  a.blockHeight(21n, "processed");
  assert.deepEqual(notices, []);
  a.deadlineReached();
  a.deadlineReached();
  a.blockHeight(21n, "finalized");
  a.blockHeight(22n, "finalized");
  a.signatureStatus({ value: [null] }, false);
  a.signatureStatus({ value: [null] }, true);
  a.signatureStatus({ value: [null] }, true);
  a.signatureStatus({ value: [{ confirmationStatus: "confirmed", err: null }] }, true);
  a.signatureStatus({ value: [{ confirmationStatus: "finalized", err: null }] }, true);
  assert.deepEqual(labels(notices), ["deadline_reached", "window_closed", "history_miss", "confirmed"]);
  assert.equal(a.snapshot().length, 12);
});

test("late evidence can correct the advice without changing the diagnosis code", () => {
  const { monitor, notices } = setup();
  monitor.deadlineReached();
  monitor.rpcAccepted();
  monitor.blockhash({ value: { lastValidBlockHeight: 50n } });
  assert.deepEqual(labels(notices), ["deadline_reached", "deadline_reached"]);
  const changed = notices.at(-1);
  assert.ok(changed?.kind === "diagnosis");
  assert.deepEqual(changed.report, inspectAppLogs(monitor.snapshot())[0]);

  const skip = setup();
  skip.monitor.observe({ attemptId: "A", event: "send_skipped", elapsedMs: 8 });
  skip.monitor.observe({ attemptId: "A", event: "simulation_error", elapsedMs: 5, instructionIndex: 1, customCode: 6001 });
  assert.deepEqual(labels(skip.notices), ["send_skipped", "send_skipped"]);
  const last = skip.notices.at(-1);
  assert.ok(last?.kind === "diagnosis" && last.report.detail.includes("6001"));
});

test("a contradictory status emits a conflict even after a confirmed error", () => {
  const { monitor, notices } = setup();
  monitor.signatureStatus({ value: [{ confirmationStatus: "confirmed", err: "redacted" }] }, true);
  monitor.signatureStatus({ value: [{ confirmationStatus: "finalized", err: null }] }, true);
  assert.deepEqual(labels(notices), ["executed_with_error", "conflict"]);
  const second = notices[1];
  assert.ok(second.kind === "diagnosis" && second.report.code === "unknown");
  assert.ok(!("conflict" in second.report));
  assert.doesNotMatch(JSON.stringify(notices), /redacted/);
});

test("only the first failure in a streak is emitted, a real lookup resets it", () => {
  const { monitor, notices } = setup();
  monitor.statusLookupFailed(true, 12);
  monitor.statusLookupFailed(true, 22);
  monitor.observe({ attemptId: "A", event: "status_missing", elapsedMs: 14, historySearched: true });
  monitor.statusLookupFailed(true, 32);
  assert.deepEqual(labels(notices), ["status_lookup_failed"]);
  monitor.observe({ attemptId: "A", event: "status_missing", elapsedMs: 33, historySearched: true });
  monitor.statusLookupFailed(true, 34);
  assert.deepEqual(labels(notices), ["status_lookup_failed", "status_lookup_failed"]);
  // Two consecutive misses keep the latest row.
  assert.deepEqual(monitor.snapshot().map(r => r.elapsedMs), [33]);
});

test("bad input cannot mix retries or introduce additional fields into the snapshot", () => {
  const { monitor, notices } = setup();
  const base = { attemptId: "A", event: "rpc_accepted", elapsedMs: 1 } as const;
  for (const invalid of [{ ...base, attemptId: "B" }, { ...base, raw: "private" },
    { ...base, [Symbol("secret")]: "private" }, { ...base, elapsedMs: -1 }]) {
    assert.throws(() => monitor.observe(invalid), TypeError);
  }
  assert.throws(() => monitor.statusLookupFailed(true, NaN), TypeError);
  assert.throws(() => setup(0), RangeError);
  assert.throws(() => createAttemptMonitor("bad id", { onNotice() {} }), TypeError);
  assert.deepEqual(notices, []);
  assert.deepEqual(monitor.snapshot(), []);
});

test("capacity stops collection once without shifting any evidence indices", () => {
  const { monitor, notices } = setup(2);
  const row: AppLog = { attemptId: "A", event: "rpc_accepted", elapsedMs: 1 };
  monitor.observe(row);
  Object.assign(row, { elapsedMs: 90 });
  monitor.deadlineReached();
  Object.assign(monitor.snapshot()[0], { elapsedMs: 30 });
  monitor.rpcAccepted();
  monitor.statusLookupFailed(true);
  assert.equal(monitor.observe(row), false);
  assert.equal(monitor.stopped, true);
  assert.deepEqual(labels(notices), ["deadline_reached", "capacity_reached"]);
  assert.equal(monitor.snapshot()[0].elapsedMs, 1);
  assert.equal(monitor.snapshot().length, 2);
});

test("throwing and rejecting sinks cannot change a watched lookup or its rejection", async () => {
  const error = new Error("original");
  let calls = 0;
  const monitor = createAttemptMonitor("A", { onNotice: () => {
    if (++calls === 1) throw Error("logging failed");
    return Promise.reject(Error("async logging failed"));
  } });
  await assert.rejects(monitor.watchStatus(Promise.reject(error), true), e => e === error);
  const ok = { value: [{ confirmationStatus: "confirmed", err: null }] } as const;
  assert.equal(await monitor.watchStatus(Promise.resolve(ok), true), ok);
  await Promise.resolve();
  assert.equal(monitor.deliveryErrors, 2);
  assert.equal(monitor.observationErrors, 0);
});

test("a broken diagnostic clock does not replace the original RPC outcome", async () => {
  const error = Error("original");
  const monitor = createAttemptMonitor("A", { onNotice() {}, now: () => NaN });
  await assert.rejects(monitor.watchStatus(Promise.reject(error), true), e => e === error);
  const miss = { value: [null] };
  assert.equal(await monitor.watchStatus(Promise.resolve(miss), true), miss);
  assert.equal(monitor.observationErrors, 2);
});

test("span events contain only fixed categories and counts, never IDs or diagnostic prose", () => {
  const events: ReturnType<typeof toSpanEvent>[] = [];
  const attempt = createAttemptMonitor("private-id", { onNotice: n => events.push(toSpanEvent(n)), maxEvents: 2 });
  attempt.simulation({ value: { err: { InstructionError: [1, { Custom: 9012 }] } } });
  attempt.sendSkipped();
  attempt.statusLookupFailed(true);
  attempt.deadlineReached();
  const report = { attemptId: "private-id", code: "window_closed", title: "", detail: "", evidence: [], nextCheck: null } as const;
  assert.deepEqual(toSpanEvent({
    kind: "diagnosis", trigger: "history_miss", processedSeen: true, report: { ...report, evidence: [] },
  }).attributes, {
    "firebell.code": "window_closed", "firebell.trigger": "history_miss", "firebell.evidence_count": 0,
    "firebell.processed_seen": true,
  });
  assert.deepEqual(events, [
    { name: "firebell.diagnosis", attributes: {
      "firebell.code": "send_skipped", "firebell.trigger": "send_skipped", "firebell.evidence_count": 2,
    } },
    { name: "firebell.status_lookup_failed", attributes: { "firebell.history_searched": true } },
    { name: "firebell.capacity_reached", attributes: { "firebell.max_events": 2 } },
  ]);
});

test("a signature seen as processed is not lost when a later history lookup misses it", () => {
  const status = (confirmationStatus: "processed" | "confirmed") => ({ value: [{ confirmationStatus, err: null }] });
  function session(steps: (attempt: ReturnType<typeof createAttemptMonitor>) => void) {
    const notices: MonitorNotice[] = [];
    let time = 0;
    const attempt = createAttemptMonitor("a", { onNotice: n => notices.push(n), now: () => time++ });
    attempt.blockhash({ lastValidBlockHeight: 20 });
    attempt.rpcAccepted();
    steps(attempt);
    return notices.map(n => n.kind === "diagnosis" ? [n.trigger, n.processedSeen, n.report.nextCheck] : [n.kind]);
  }
  const anotherRpc = "Repeat the history lookup through another RPC before considering a retry. Execution remains unknown.";

  assert.deepEqual(session(a => {
    a.signatureStatus(status("processed"), true);
    a.signatureStatus(status("processed"), true);
    a.blockHeight(21, "finalized");
    a.signatureStatus({ value: [null] }, true);
    a.signatureStatus({ value: [null] }, true);
    a.signatureStatus(status("confirmed"), true);
  }), [
    ["window_closed", true, "Check for a later status observation with transaction history enabled."],
    ["history_miss", true, anotherRpc], ["confirmed", undefined, null],
  ]);

  // A sighting after the miss revises the advice once.
  const late = session(a => {
    a.blockHeight(21, "finalized");
    a.signatureStatus({ value: [null] }, true);
    a.signatureStatus(status("processed"), true);
    a.statusProcessed();
  });
  assert.deepEqual(late.map(n => n.slice(0, 2)), [
    ["window_closed", undefined], ["history_miss", undefined], ["history_miss", true],
  ]);

  // Before closure it stays quiet, and an indeterminate status is no sighting.
  assert.deepEqual(session(a => a.statusProcessed()), []);
  assert.deepEqual(session(a => {
    a.statusIndeterminate();
    a.blockHeight(21, "finalized");
  }).map(n => n[1]), [undefined]);
});
