import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { replay, type Observation } from "./index.ts";
import { replayIncident, replayReport, type IncidentRow } from "./sdk.ts";
import { loadRecipe, recipes } from "./cookbook/recipes.ts";

function fixture(name: "wallet"): Observation[];
function fixture(name: "timeout" | "retry" | "simulation" | "expiry" | "rpc" | "lost" | "lost-expired" | "lost-retry"): IncidentRow[];
function fixture(name: string) {
  return JSON.parse(readFileSync(new URL(`./cookbook/fixtures/${name}.json`, import.meta.url), "utf8"));
}

test("cookbook timeout leaves execution open until the late confirmation", () => {
  const rows = fixture("timeout");
  const { attemptId } = rows[0];
  const { notices, outcomes } = replayIncident(rows);
  assert.deepEqual(notices, [
    { at: 1, attemptId, trigger: "deadline_reached", code: "unknown", evidence: [0, 1] },
    { at: 2, attemptId, trigger: "confirmed", code: "confirmed", evidence: [2] },
  ]);
  assert.deepEqual(outcomes, [{ attemptId, code: "confirmed", evidence: [2] }]);
});

test("cookbook retry can confirm before the original, and both can execute", () => {
  const rows = fixture("retry");
  const original = rows[0].attemptId;
  const retry = rows[2].attemptId;
  assert.notEqual(original, retry);
  assert.deepEqual(replayIncident(rows.slice(0, 4)).outcomes, [
    { attemptId: original, code: "unknown", evidence: [0, 1] },
    { attemptId: retry, code: "confirmed", evidence: [3] },
  ]);
  assert.deepEqual(replayIncident(rows).outcomes, [
    { attemptId: original, code: "confirmed", evidence: [4] },
    { attemptId: retry, code: "confirmed", evidence: [3] },
  ]);
});

test("cookbook simulation error needs an explicit skip decision", () => {
  const rows = fixture("simulation");
  assert.partialDeepStrictEqual(rows[0], { event: "simulation_error", instructionIndex: 2, customCode: 6001 });
  assert.equal(replayReport(rows.slice(0, 1)).attempts[0].code, "unknown");
  assert.deepEqual(replayIncident(rows).outcomes, [
    { attemptId: rows[0].attemptId, code: "send_skipped", evidence: [0, 1] },
  ]);
});

test("cookbook expiry needs a height above the limit, then a separate history search", () => {
  const rows = fixture("expiry");
  assert.partialDeepStrictEqual(rows[0], { lastValidBlockHeight: 312450 });
  assert.partialDeepStrictEqual(rows[2], { event: "finalized_height", height: 312450 });
  assert.equal(replayReport(rows.slice(0, 3)).attempts[0].code, "unknown");
  const { notices, outcomes } = replayIncident(rows);
  assert.deepEqual(notices.map(n => [n.at, n.trigger]), [[3, "window_closed"], [4, "history_miss"]]);
  assert.deepEqual(outcomes, [
    { attemptId: rows[0].attemptId, code: "window_closed", evidence: [0, 1, 3, 4] },
  ]);
  const recentOnly = [...rows.slice(0, 4), { ...rows[4], historySearched: false }];
  assert.deepEqual(replayIncident(recentOnly).outcomes[0].evidence, [0, 1, 3]);
});

test("cookbook RPC failure and miss stay unresolved, conflicting executions reopen the case", () => {
  const rows = fixture("rpc");
  assert.throws(() => replayReport(rows), TypeError);
  assert.partialDeepStrictEqual(rows[2], { event: "status_missing", historySearched: true });
  assert.equal(replayIncident(rows.slice(0, 3)).outcomes[0].code, "unknown");
  const { notices, outcomes } = replayIncident(rows);
  assert.deepEqual(notices.map(n => [n.at, n.trigger]), [
    [1, "status_lookup_failed"], [3, "confirmed"], [4, "conflict"],
  ]);
  assert.deepEqual(outcomes, [{ attemptId: rows[0].attemptId, code: "unknown", evidence: [3, 4] }]);
});

test("cookbook wallet decline requires an explicit response", () => {
  const rows = fixture("wallet");
  const waiting = rows.slice(0, 2);
  assert.equal(replay(waiting).outcome, "pending");
  assert.equal(replay([...waiting, { atMs: rows[2].atMs, kind: "timeout" }]).outcome, "unknown");
  assert.deepEqual(replay(rows), { events: rows, outcome: "declined" });
  assert.throws(() => replayReport(rows), TypeError);
});

test("cookbook lost send response stays open until a confirmation or an expiry", () => {
  const late = fixture("lost");
  const expired = fixture("lost-expired");
  const { attemptId } = late[0];
  assert.deepEqual(late.slice(0, 2), expired.slice(0, 2));
  assert.deepEqual(replayIncident(late.slice(0, 2)).outcomes, [{ attemptId, code: "unknown", evidence: [1] }]);
  assert.deepEqual(replayIncident(late).outcomes, [{ attemptId, code: "confirmed", evidence: [2] }]);
  assert.deepEqual(replayIncident(expired).outcomes, [{ attemptId, code: "window_closed", evidence: [0, 1, 2, 3] }]);
});

test("cookbook retry after a lost response can execute both payments", () => {
  const rows = fixture("lost-retry");
  // A different blockhash means different bytes, so the network cannot deduplicate B.
  assert.partialDeepStrictEqual(rows[0], { attemptId: "A", lastValidBlockHeight: 802100 });
  assert.partialDeepStrictEqual(rows[2], { attemptId: "B", lastValidBlockHeight: 802260 });
  assert.deepEqual(replayIncident(rows.slice(0, 2)).outcomes, [{ attemptId: "A", code: "unknown", evidence: [1] }]);
  assert.deepEqual(replayIncident(rows.slice(0, 5)).outcomes, [
    { attemptId: "A", code: "unknown", evidence: [1] },
    { attemptId: "B", code: "confirmed", evidence: [4] },
  ]);
  assert.deepEqual(replayIncident(rows).outcomes, [
    { attemptId: "A", code: "confirmed", evidence: [5] },
    { attemptId: "B", code: "confirmed", evidence: [4] },
  ]);
  const { frames, focus } = loadRecipe(recipes.find(r => r.id === "lost-retry")!);
  assert.match(frames[focus].next, /signature the app saved before sending/);
  assert.match(frames.at(-1)!.finding, /duplicate effect is possible/);
});

test("the viewer and CLI use only the evidence available at each step", () => {
  for (const recipe of recipes) {
    const { frames, events, focus } = loadRecipe(recipe);
    assert.ok(focus >= 0 && focus < frames.length - 1);
    assert.equal(frames.length, events.length);
    for (const [at, frame] of frames.entries()) {
      assert.ok(frame.finding && frame.next);
      for (const { attemptId, evidence } of frame.outcomes) {
        for (const i of evidence) {
          assert.ok(i >= 0 && i <= at);
          assert.equal(events[i].attemptId, attemptId);
        }
      }
    }
    const paused = run(recipe.id, "--at", String(focus));
    assert.equal(paused.status, 0, paused.stderr);
    assert.ok(paused.stdout.includes(frames[focus].finding));
    assert.ok(paused.stdout.includes(frames[focus].next));
    assert.ok(!paused.stdout.includes(frames.at(-1)!.finding));
    assert.equal(paused.stdout.split("\n").filter(line => line.startsWith("#")).length, focus + 1);
  }
});

test("the app holds a conflicting receipt and flags possible duplicate effects", () => {
  const retry = run("retry");
  assert.equal(retry.status, 0);
  assert.match(retry.stdout, /duplicate effect is possible/);
  assert.match(retry.stdout, /reconcile both effects/);
  const conflict = run("rpc");
  assert.equal(conflict.status, 0);
  assert.match(conflict.stdout, /unknown.*#3, #4/);
  assert.match(conflict.stdout, /Hold the receipt/);
});

test("invalid cases and row selectors never read paths or echo their arguments", () => {
  for (const args of [["../private"], ["wallet", "--at", "3"], ["expiry", "--at", "-1"],
    ["timeout", "--at", "1.5"], ["retry", "--private"]]) {
    const result = run(...args);
    assert.equal(result.status, 2);
    assert.equal(result.stdout, "");
    assert.doesNotMatch(result.stderr, /private|file:\/\//);
  }
});

function run(...args: string[]) {
  return spawnSync(process.execPath, ["cookbook.ts", ...args], {
    cwd: import.meta.dirname, encoding: "utf8", timeout: 5000,
  });
}
