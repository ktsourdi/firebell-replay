import assert from "node:assert/strict";
import test from "node:test";
import {
  createAttemptMonitor, createKitAttempt, generateRegressionTest, inspectAppLogs, replayIncident,
  type AppLog, type MonitorNotice,
} from "./sdk.ts";

type Event = AppLog extends infer T ? T extends AppLog ? Omit<T, "attemptId" | "elapsedMs"> : never : never;
const uuid = "6f1c2b9e-4d3a-4c58-9b7e-2a1d0f8e5c34";
const logs = (...events: Event[]) => events.map((event, i) => ({ attemptId: uuid, elapsedMs: i, ...event }) as AppLog);
const inspect = (...events: Event[]) => {
  const [{ code, evidence, detail, nextCheck }] = inspectAppLogs(logs(...events));
  return { code, detail, nextCheck, evidence: evidence.map(e => e.index) };
};

const bound = { event: "blockhash_observed", lastValidBlockHeight: 20 } as const;
const uncertain = { event: "send_uncertain" } as const;
const rejected = { event: "send_rejected" } as const;
const accepted = { event: "rpc_accepted" } as const;
const deadline = { event: "deadline_reached" } as const;
const closed = { event: "finalized_height", height: 21 } as const;
const miss = { event: "status_missing", historySearched: true } as const;
const confirmed = { event: "confirmed", execution: "success" } as const;

test("a lost response stays unknown and explains what to do without a signature", () => {
  const before = inspect(bound, uncertain);
  assert.equal(before.code, "unknown");
  assert.deepEqual(before.evidence, [1]);
  assert.match(before.detail, /may have been sent/);
  assert.match(before.nextCheck ?? "", /signature saved before sending.*Without a saved signature/);
  const after = inspect(bound, uncertain, deadline);
  assert.deepEqual([after.code, after.evidence], ["unknown", [1, 2]]);
  assert.match(after.detail, /may have been sent.*stopped waiting/);
});

test("an RPC rejection stays unknown, since the same bytes may have been sent elsewhere", () => {
  const { code, detail, nextCheck } = inspect(rejected);
  assert.equal(code, "unknown");
  assert.match(detail, /sent another way/);
  assert.match(nextCheck ?? "", /send error/);
  assert.equal(inspect(rejected, confirmed).code, "confirmed");
});

test("expiry after an uncertain or rejected send closes the window without claiming failure", () => {
  for (const send of [uncertain, rejected]) {
    const open = inspect(bound, send, closed);
    assert.deepEqual([open.code, open.evidence], ["window_closed", [0, 1, 2]]);
    assert.match(open.nextCheck ?? "", /Without a saved signature/);
    const checked = inspect(bound, send, closed, miss);
    assert.deepEqual([checked.code, checked.evidence], ["window_closed", [0, 1, 2, 3]]);
    assert.match(checked.nextCheck ?? "", /Execution remains unknown/);
    assert.equal(inspect(bound, send, closed, miss, confirmed).code, "confirmed");
    assert.equal(inspect(bound, send, closed, miss, { event: "confirmed", execution: "error" }).code, "executed_with_error");
    // A bound recorded after the attempt may belong to a refreshed blockhash.
    assert.equal(inspect(send, bound, closed, miss).code, "unknown");
  }
});

test("acceptance outranks a lost response, which outranks a rejection, in any order", () => {
  for (const [stronger, weaker] of [[accepted, uncertain], [accepted, rejected], [uncertain, rejected]]) {
    const alone = inspect(stronger, deadline);
    for (const [first, second] of [[stronger, weaker], [weaker, stronger]]) {
      const both = inspect(first, second, deadline);
      assert.deepEqual([both.detail, both.nextCheck], [alone.detail, alone.nextCheck]);
      assert.deepEqual(both.evidence, [first === stronger ? 0 : 1, 2]);
    }
  }
});

test("an explicit skip conflicts with any attempted send", () => {
  for (const send of [uncertain, rejected]) {
    for (const [first, second] of [[{ event: "send_skipped" } as const, send], [send, { event: "send_skipped" } as const]]) {
      const report = inspect(first, second);
      assert.deepEqual([report.code, report.evidence], ["unknown", [0, 1]]);
      assert.match(report.detail, /conflict/);
    }
  }
});

test("the cited rows alone support every resolved or closed finding", () => {
  const events: Event[] = [bound, uncertain, rejected, accepted, deadline, closed, miss, confirmed,
    { event: "finalized_height", height: 19 }, { event: "status_missing", historySearched: false }];
  let state = 7;
  for (let i = 0; i < 3000; i++) {
    const rows = logs(...Array.from({ length: 8 }, () => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return events[Math.floor(state / 2 ** 32 * events.length)];
    }));
    const [report] = inspectAppLogs(rows);
    if (report.code === "unknown") continue;
    const [cited] = inspectAppLogs(report.evidence.map(e => rows[e.index]));
    assert.deepEqual([cited.code, cited.detail], [report.code, report.detail], JSON.stringify(rows));
  }
});

test("both recorders accept a UUID and keep a lost response quiet until the app stops waiting", () => {
  const kit = createKitAttempt(uuid, () => 0);
  kit.sendUncertain();
  kit.sendRejected();
  assert.deepEqual(kit.snapshot(), [
    { attemptId: uuid, elapsedMs: 0, event: "send_uncertain" },
    { attemptId: uuid, elapsedMs: 0, event: "send_rejected" },
  ]);

  const notices: MonitorNotice[] = [];
  const attempt = createAttemptMonitor(uuid, { now: () => 0, onNotice: n => { notices.push(n); } });
  attempt.blockhash({ lastValidBlockHeight: 20 });
  attempt.sendUncertain();
  assert.equal(notices.length, 0);
  attempt.deadlineReached();
  attempt.rpcAccepted(); // Resending the same signed bytes got an answer.
  attempt.signatureStatus({ value: { confirmationStatus: "confirmed", err: null } }, true);
  assert.deepEqual(notices.map(n => n.kind === "diagnosis" && [n.trigger, n.report.evidence.map(e => e.index)]),
    [["deadline_reached", [1, 2]], ["deadline_reached", [2, 3]], ["confirmed", [4]]]);
});

test("a UUID incident replays, and its generated test replaces the ID", () => {
  const rows = logs(bound, uncertain, closed, miss);
  assert.deepEqual(replayIncident(rows).notices.map(n => [n.at, n.trigger]), [[2, "window_closed"], [3, "history_miss"]]);
  const source = generateRegressionTest(rows);
  assert.match(source, /send_uncertain/);
  assert.ok(!source.includes(uuid));
});

test("attempt IDs admit UUIDs in either case but still reject addresses and signatures", () => {
  for (const id of [uuid, uuid.toUpperCase(), "a".repeat(31)]) assert.doesNotThrow(() => createKitAttempt(id));
  for (const id of ["", "a".repeat(32), "1".repeat(43), "1".repeat(44), "1".repeat(88), uuid.replaceAll("-", ""),
    uuid + "\n", `{${uuid}}`, uuid.slice(1), "g" + uuid.slice(1), "a".repeat(36)]) {
    assert.throws(() => createKitAttempt(id), { message: "Invalid attempt ID." });
  }
});
