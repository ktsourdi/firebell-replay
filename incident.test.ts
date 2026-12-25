import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { exampleIncident } from "./example-monitor.ts";
import {
  createAttemptMonitor, generateRegressionTest, replayIncident, replayReport, type IncidentRow,
} from "./sdk.ts";

const incident = exampleIncident();

test("the captured backend example preserves retry separation and late evidence", () => {
  assert.deepEqual(incident, JSON.parse(readFileSync(new URL("./examples/incident.json", import.meta.url), "utf8")));
  // Row 7 arrived after closure but observed a miss before it. It must stay quiet.
  assert.deepEqual(replayIncident(incident), {
    notices: [
      { at: 2, attemptId: "A", trigger: "deadline_reached", code: "unknown", evidence: [1, 2] },
      { at: 5, attemptId: "B", trigger: "confirmed", code: "confirmed", evidence: [5] },
      { at: 6, attemptId: "A", trigger: "window_closed", code: "window_closed", evidence: [0, 1, 6] },
      { at: 8, attemptId: "A", trigger: "status_lookup_failed", historySearched: true },
      { at: 9, attemptId: "A", trigger: "history_miss", code: "window_closed", evidence: [0, 1, 6, 9] },
      { at: 10, attemptId: "A", trigger: "confirmed", code: "confirmed", evidence: [10] },
    ],
    outcomes: [
      { attemptId: "A", code: "confirmed", evidence: [10] },
      { attemptId: "B", code: "confirmed", evidence: [5] },
    ],
  });
  const before = replayIncident(incident.slice(0, 9));
  assert.deepEqual(before.outcomes[0], { attemptId: "A", code: "window_closed", evidence: [0, 1, 6] });
  assert.throws(() => replayReport(incident), TypeError);
});

test("dropped RPC responses, quiet repeats and processed resets survive capture", async () => {
  const rows: IncidentRow[] = [];
  const monitor = createAttemptMonitor("a", { onNotice() {}, onObservation: row => rows.push(row), now: () => 0 });
  const error = Error("private payload");
  await assert.rejects(monitor.watchStatus(Promise.reject(error), true), e => e === error);
  monitor.statusLookupFailed(true);
  monitor.signatureStatus({ value: [{ confirmationStatus: "processed", err: "private payload" }] }, true);
  monitor.statusLookupFailed(true);
  monitor.statusLookupFailed(false);
  assert.deepEqual(monitor.snapshot(), []);
  assert.equal(rows.length, 5);
  assert.doesNotMatch(JSON.stringify(rows), /private/);
  const { notices, outcomes } = replayIncident(rows);
  assert.deepEqual(notices, [0, 3, 4].map(at => ({
    at, attemptId: "a", trigger: "status_lookup_failed", historySearched: at !== 4,
  })));
  assert.deepEqual(outcomes, [{ attemptId: "a", code: null, evidence: [] }]);
  assert.throws(() => replayReport([rows[2]]), TypeError);
});

test("quiet attempts and contradictory execution results have explicit outcomes", () => {
  const { notices, outcomes } = replayIncident([
    { attemptId: "a", elapsedMs: 1, event: "rpc_accepted" },
    { attemptId: "b", elapsedMs: 1, event: "confirmed", execution: "error" },
    { attemptId: "b", elapsedMs: 1, event: "confirmed", execution: "success" },
  ]);
  assert.deepEqual(notices.map(n => n.trigger), ["executed_with_error", "conflict"]);
  assert.deepEqual(outcomes, [
    { attemptId: "a", code: "unknown", evidence: [0] },
    { attemptId: "b", code: "unknown", evidence: [1, 2] },
  ]);
});

test("generation is deterministic, strips IDs and avoids serializing input methods", () => {
  const rows = incident.map(row => ({ ...row, attemptId: row.attemptId === "A" ? "__proto__" : "private-ID" }));
  Object.defineProperty(rows[0], "toJSON", { value() { throw Error("Must not call this"); } });
  assert.equal(generateRegressionTest(rows), generateRegressionTest(incident));
  assert.equal(rows[1].attemptId, "__proto__");
  assert.doesNotMatch(generateRegressionTest(rows), /private-ID|__proto__|nextCheck|detail|title/);
});

test("reject malformed or truncated input instead of recording a partial baseline", () => {
  for (const bad of [null, {}, [], Array(2), [null], [incident[0], { ...incident[8], raw: "secret" }],
    [{ ...incident[8], historySearched: 1 }], [{ ...incident[8], elapsedMs: Infinity }],
    [{ kind: "status_processed", attemptId: "a", error: null }],
    [{ kind: "capacity_reached", attemptId: "a", maxEvents: 1 }],
    [{ ...incident[1], [Symbol()]: 2 }], Array(1025).fill(incident[8])]) {
    assert.throws(() => generateRegressionTest(bad), TypeError);
  }
  assert.throws(() => generateRegressionTest(Array(129).fill(incident[1])), RangeError);
  assert.equal(replayIncident(Array(128).fill(incident[1])).outcomes[0].code, "unknown");
});

test("a broken capture sink cannot change app results, records or notices", async () => {
  const notices: string[] = [];
  const monitor = createAttemptMonitor("a", {
    onNotice: n => notices.push(n.kind),
    onObservation(row) {
      Object.assign(row, { attemptId: "changed" });
      if ("kind" in row) throw Error();
      return Promise.reject(Error());
    },
  });
  monitor.statusLookupFailed(true);
  const ok = { value: [{ confirmationStatus: "confirmed", err: null }] } as const;
  assert.equal(await monitor.watchStatus(Promise.resolve(ok), true), ok);
  assert.equal(monitor.deliveryErrors, 2);
  assert.equal(monitor.snapshot()[0].attemptId, "a");
  assert.deepEqual(notices, ["status_lookup_failed", "diagnosis"]);
});

test("reentering from the capture handler cannot erase an outstanding deadline", () => {
  const triggers: string[] = [];
  const monitor = createAttemptMonitor("a", {
    onNotice(n) { if (n.kind === "diagnosis") triggers.push(n.trigger); },
    onObservation() {
      monitor.signatureStatus({ value: [{ confirmationStatus: "confirmed", err: null }] }, true);
    },
  });
  monitor.deadlineReached();
  assert.equal(monitor.deliveryErrors, 1);
  assert.deepEqual(triggers, ["deadline_reached"]);
  assert.equal(monitor.snapshot().length, 1);
});

test("a replayed incident and its generated test keep a processed sighting", () => {
  const rows: IncidentRow[] = [
    { attemptId: "a", elapsedMs: 1, event: "blockhash_observed", lastValidBlockHeight: 20 },
    { attemptId: "a", elapsedMs: 2, event: "rpc_accepted" },
    { kind: "status_processed", attemptId: "a" },
    { attemptId: "a", elapsedMs: 3, event: "finalized_height", height: 21 },
    { attemptId: "a", elapsedMs: 4, event: "status_missing", historySearched: true },
  ];
  const seen = replayIncident(rows).notices;
  assert.deepEqual(seen, [
    { at: 3, attemptId: "a", trigger: "window_closed", code: "window_closed", evidence: [0, 1, 3], processedSeen: true },
    { at: 4, attemptId: "a", trigger: "history_miss", code: "window_closed", evidence: [0, 1, 3, 4], processedSeen: true },
  ]);
  assert.match(generateRegressionTest(rows), /"processedSeen":true/);
  const unseen = replayIncident(rows.toSpliced(2, 1)).notices;
  assert.ok(unseen.every(n => !("processedSeen" in n)));
});
