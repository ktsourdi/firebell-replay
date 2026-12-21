import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { header, roundsFor, toCsv } from "./protocol.mjs";

function pair(session = 1) {
  return roundsFor(session).map((round, index) => ({
    ...round, session, setup_seconds: index === 0 ? 45 : null, round_seconds: 90,
    manual_checks: 3, replay_runs: round.mode === "replay" ? 1 : 0,
    correct_out_of_2: 2, unsafe_claim: false, timeout: false,
  }));
}

test("every four sessions counterbalance both case and replay order", () => {
  const assignments = [
    ["A alone", "B replay"], ["A replay", "B alone"],
    ["B alone", "A replay"], ["B replay", "A alone"],
  ];
  for (const session of [1, 2, 3, 4, 5, 6, 7, 8, 9999]) {
    const expected = assignments[(session - 1) % 4];
    assert.deepEqual(roundsFor(session).map(r => r.case + " " + r.mode), expected);
    assert.ok(toCsv(pair(session)).startsWith(header + "\n"));
  }
  for (const value of [0, -1, 0.5, 10000, Infinity, NaN, "1", null, true]) {
    assert.throws(() => roundsFor(value), RangeError);
  }
});

test("export follows the guide, preserving a zero-use replay and a timed-out round", () => {
  const guide = readFileSync(new URL("./facilitator.md", import.meta.url), "utf8");
  assert.equal(header, guide.split(/\r?\n/).find(line => line.startsWith("session,case,")));
  const rows = pair(2);
  Object.assign(rows[0], { setup_seconds: 0, replay_runs: 0, round_seconds: 0, manual_checks: 0 });
  Object.assign(rows[1], { round_seconds: 180, timeout: true, unsafe_claim: true, correct_out_of_2: 1 });
  const original = structuredClone(rows);
  assert.equal(toCsv(rows), header + "\n2,A,replay,0,0,0,0,2,0,0\n2,B,alone,,180,3,0,1,1,1\n");
  assert.deepEqual(rows, original);
});

test("rounds must follow one session's exact assignments and order", () => {
  const [first, second] = pair();
  for (const invalid of [null, [], [first], [first, second, first], [first, null], [first, first],
    [second, first], [first, { ...second, session: 5 }], [first, { ...second, mode: "alone" }],
    [first, { ...second, case: "A" }], [first, { ...second, setup_seconds: 0 }]]) {
    assert.throws(() => toCsv(invalid), TypeError);
  }
});

test("bounds, timeout, scoring and mode rules are checked before serialization", () => {
  const rows = pair(2);
  Object.assign(rows[0], { setup_seconds: 86400, round_seconds: 179, manual_checks: 999, replay_runs: 999 });
  assert.doesNotThrow(() => toCsv(rows));
  for (const patch of [
    { setup_seconds: null }, { setup_seconds: 86401 }, { round_seconds: 181 }, { round_seconds: -1 },
    { round_seconds: 180 }, { timeout: true }, { timeout: 0 }, { unsafe_claim: 0 }, { unsafe_claim: true },
    { correct_out_of_2: 3 }, { correct_out_of_2: -1 }, { manual_checks: 1.5 }, { manual_checks: 1000 },
    { replay_runs: -1 }, { replay_runs: 1000 }, { replay_runs: "0" },
  ]) assert.throws(() => toCsv([{ ...rows[0], ...patch }, rows[1]]), TypeError);
  assert.throws(() => toCsv([rows[0], { ...rows[1], replay_runs: 1 }]), TypeError);
});

test("missing, extra and free-text fields cannot leak into errors or exports", () => {
  const [first, second] = pair();
  const { timeout, ...missing } = first;
  let read = false;
  const accessor = { ...first, get manual_checks() { read = true; return 2; } };
  for (const row of [
    missing, accessor, { ...first, notes: "private" }, { ...first, [Symbol("private")]: true },
    { ...first, case: "=private" }, { ...first, manual_checks: "private,1\n" },
  ]) assert.throws(() => toCsv([row, second]), { name: "TypeError", message: "Invalid trial records." });
  assert.equal(read, false);
});
