import assert from "node:assert/strict";
import test from "node:test";
import { roundsFor, toCsv } from "./protocol.mjs";
import { summarize } from "./summary.mjs";

function session(id, alone = {}, replay = {}, setup = 10) {
  return toCsv(roundsFor(id).map((round, i) => ({
    ...round, session: id, setup_seconds: i === 0 ? setup : null,
    round_seconds: 60, manual_checks: 4, replay_runs: Number(round.mode === "replay"),
    correct_out_of_2: 2, unsafe_claim: false, timeout: false,
    ...(round.mode === "replay" ? replay : alone),
  })));
}

test("actual replay usage differs from availability, even in a perfect pair", () => {
  const result = summarize([session(2, {}, { replay_runs: 0, round_seconds: 1 })]);
  assert.equal(result.eligible, 0);
  assert.equal(result.used, 0);
  assert.equal(result.medianSecondsDelta, null);
  assert.equal(result.medianChecksDelta, null);
  assert.equal(result.byMode.replay.correct, 2);
});

test("pair first, then take medians regardless of case, file and mode order", () => {
  const inputs = [
    session(1, { round_seconds: 80, manual_checks: 6 }, { round_seconds: 10 }, 35),
    session(2, { round_seconds: 90 }, { round_seconds: 100, manual_checks: 7 }, 10),
    session(3, { round_seconds: 140 }, { round_seconds: 120, manual_checks: 5 }, 15),
  ];
  const result = summarize(inputs);
  assert.equal(result.medianSecondsDelta, 20);
  assert.equal(result.medianChecksDelta, -1);
  assert.equal(result.medianSetupSeconds, 15);
  assert.equal(result.eligible, 3);
  assert.deepEqual(result.assignments.map(a => a.sessions), [1, 1, 1, 0]);
  assert.deepEqual(summarize(inputs.toReversed()), result);
  assert.equal(summarize(inputs.slice(0, 2)).medianChecksDelta, -0.5);
});

test("all rounds contribute to safety and accuracy, including overlapping flags", () => {
  const results = summarize([
    session(1, { unsafe_claim: true, correct_out_of_2: 1, timeout: true, round_seconds: 180 }),
    session(2, {}, { correct_out_of_2: 1 }),
    session(3, {}, { round_seconds: 180, timeout: true }),
    session(4), session(5, {}, { replay_runs: 0 }),
  ]);
  assert.equal(results.sessions, 5);
  assert.equal(results.used, 4);
  assert.equal(results.eligible, 1);
  assert.equal(results.medianSecondsDelta, 0);
  assert.deepEqual(results.byMode.alone, { correct: 9, unsafe: 1, timeouts: 1 });
  assert.deepEqual(results.byMode.replay, { correct: 9, unsafe: 0, timeouts: 1 });
  assert.deepEqual(results.assignments.map(a => a.eligible), [0, 0, 0, 1]);
});

test("handle common line endings, reject duplicate sessions even if scores differ", () => {
  const csv = session(1);
  assert.deepEqual(summarize(["\uFEFF" + csv.trimEnd().replaceAll("\n", "\r\n")]), summarize([csv]));
  assert.throws(() => summarize([csv, session(1, { manual_checks: 9 })]), /Duplicate/);
});

test("reject the entire batch on malformed rows without reflecting private text", () => {
  const csv = session(1);
  const [, a, b] = csv.split("\n");
  assert.throws(() => summarize([]));
  for (const bad of [null, "", "private", csv + "extra", csv.replace(a, b), csv.replace(b, ""),
    csv.replace("alone", "=private"), csv.replace("60", "6e1"), csv.replace("60", ""),
    csv.replace("60", "060"), csv.replace("60", "180"), csv.replace("replay,,", "replay,0,"),
    csv.replace("2,0,0", "2,true,0"), csv.replace("1,2,0,0", "2,2,0,0"), csv.replace(a, a + ","),
    csv.replace("manual_checks", "private"), "x".repeat(1025)]) {
    assert.throws(() => summarize([session(2), bad]),
      { name: "TypeError", message: "Use the original two-row CSV from each browser session." });
  }
});
