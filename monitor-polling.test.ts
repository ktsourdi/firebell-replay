import assert from "node:assert/strict";
import test from "node:test";
import {
  createAttemptMonitor, inspectAppLogs, replayIncident, type AppLog, type AttemptReport, type MonitorNotice,
} from "./sdk.ts";

type Event = AppLog extends infer T ? T extends AppLog ? Omit<T, "attemptId" | "elapsedMs"> : never : never;
const row = (elapsedMs: number, event: Event) => ({ attemptId: "A", elapsedMs, ...event }) as AppLog;

/** Two lookups and a height every 500 ms, until a confirmation at 80 seconds. */
function polling(lastValidBlockHeight: number): AppLog[] {
  const rows = [
    row(0, { event: "blockhash_observed", lastValidBlockHeight }),
    row(10, { event: "rpc_accepted" }),
  ];
  for (let ms = 500; ms < 80_000; ms += 500) {
    if (ms === 30_000) rows.push(row(ms, { event: "deadline_reached" }));
    rows.push(row(ms, { event: "finalized_height", height: ms / 500 }));
    rows.push(row(ms, { event: "status_missing", historySearched: false }));
    rows.push(row(ms, { event: "status_missing", historySearched: true }));
  }
  rows.push(row(80_000, { event: "confirmed", execution: "success" }));
  return rows;
}

function run(rows: readonly AppLog[]) {
  const notices: MonitorNotice[] = [];
  const monitor = createAttemptMonitor("A", { onNotice: n => notices.push(n) });
  for (const log of rows) assert.equal(monitor.observe(log), true);
  const triggers = notices.map(n => n.kind === "diagnosis" ? n.trigger : n.kind);
  return { monitor, notices, triggers };
}

for (const [name, limit, expected] of [
  ["an open window", 1000, ["deadline_reached", "confirmed"]],
  ["a closed window", 100, ["deadline_reached", "window_closed", "history_miss", "confirmed"]],
] as const) {
  test(`frequent polling keeps a confirmation at 80 seconds after ${name}`, () => {
    const rows = polling(limit);
    const { monitor, notices, triggers } = run(rows);
    assert.deepEqual(triggers, expected);
    assert.equal(monitor.stopped, false);
    assert.ok(monitor.snapshot().length < 24);
    assert.equal(inspectAppLogs(monitor.snapshot())[0].code, "confirmed");

    // Every citation delivered along the way still points to the same row.
    const saved = monitor.snapshot();
    for (const notice of notices) {
      assert.ok(notice.kind === "diagnosis");
      for (const { index, elapsedMs, event } of notice.report.evidence) {
        assert.deepEqual({ elapsedMs, event }, { elapsedMs: saved[index].elapsedMs, event: saved[index].event });
      }
    }
  });
}

test("incident citations use original rows after polling was compacted", () => {
  const rows = polling(100);
  const { notices, outcomes } = replayIncident(rows);
  const at = (event: AppLog["event"], ms: number) => rows.findIndex(r => r.event === event && r.elapsedMs === ms);
  const closed = at("finalized_height", 50_500);
  const deadline = at("deadline_reached", 30_000);
  const height = at("finalized_height", 29_500);
  assert.deepEqual(notices.map(n => ["evidence" in n ? n.evidence : null, n.at]), [
    // The report covers the latest height and the history miss that followed it.
    [[0, 1, height, height + 2], deadline],
    [[0, 1, closed], closed],
    [[0, 1, closed, closed + 2], closed + 2],
    [[rows.length - 1], rows.length - 1],
  ]);
  assert.deepEqual(outcomes, [{ attemptId: "A", code: "confirmed", evidence: [rows.length - 1] }]);
});

test("compaction keeps the highest height and the latest lookup, whatever the arrival order", () => {
  const { monitor } = run([
    row(5, { event: "finalized_height", height: 9 }),
    row(6, { event: "finalized_height", height: 8 }),
    row(9, { event: "status_missing", historySearched: true }),
    row(7, { event: "status_missing", historySearched: true }),
  ]);
  assert.deepEqual(monitor.snapshot().map(r => r.elapsedMs), [5, 9]);
});

// Deterministic generator, so a failure can be reproduced from its seed.
function random(seed: number) {
  return (max: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor(seed / 2 ** 32 * max);
  };
}

function generate(seed: number): AppLog[] {
  const pick = random(seed);
  const rows: AppLog[] = [];
  let height = 0;
  for (let i = 0; i < 30; i++) {
    const n = pick(24);
    const event: Event =
      n < 8 ? { event: "finalized_height", height: height += pick(3) } :
      n < 18 ? { event: "status_missing", historySearched: n < 14 } :
      n < 20 ? { event: (["rpc_accepted", "send_uncertain", "send_rejected"] as const)[pick(3)] } :
      n < 22 ? { event: "blockhash_observed", lastValidBlockHeight: 6 } :
      n < 23 ? { event: "deadline_reached" } : { event: "confirmed", execution: "success" };
    // Repeated timestamps exercise input order as the tie breaker.
    rows.push(row(i - i % 2, event));
  }
  return rows;
}

const missed = (report: AttemptReport) => report.evidence.some(e => e.event === "status_missing");

test("compaction never changes the diagnosis or advice of an ordered attempt", () => {
  for (let seed = 0; seed < 400; seed++) {
    const rows = generate(seed);
    const monitor = createAttemptMonitor("A", { onNotice() {} });
    for (const [i, log] of rows.entries()) {
      monitor.observe(log);
      const [full] = inspectAppLogs(rows.slice(0, i + 1));
      const [kept] = inspectAppLogs(monitor.snapshot());
      assert.deepEqual([kept.code, kept.detail, kept.nextCheck], [full.code, full.detail, full.nextCheck], `seed ${seed}, row ${i}`);
    }
  }
});

test("with late arrivals, compaction can ask for another check but never claims more", () => {
  for (let seed = 0; seed < 400; seed++) {
    const pick = random(seed + 1000);
    const rows = generate(seed).map(log => ({ log, key: log.elapsedMs + pick(12) }))
      .sort((a, b) => a.key - b.key).map(({ log }) => log);
    const monitor = createAttemptMonitor("A", { onNotice() {} });
    for (const [i, log] of rows.entries()) {
      monitor.observe(log);
      const [full] = inspectAppLogs(rows.slice(0, i + 1));
      const [kept] = inspectAppLogs(monitor.snapshot());
      // A dropped poll may leave expiry unproven until the next one arrives.
      if (kept.code !== full.code) {
        assert.deepEqual([kept.code, full.code], ["unknown", "window_closed"], `seed ${seed}, row ${i}`);
      }
      if (kept.code === "window_closed" && missed(kept)) assert.ok(missed(full), `seed ${seed}, row ${i}`);
    }
  }
});
