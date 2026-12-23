import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import Ajv2020 from "ajv/dist/2020.js";
import v1InputSchema from "./v1/input.json" with { type: "json" };
import v1OutputSchema from "./v1/output.json" with { type: "json" };
import inputSchema from "./v2/input.json" with { type: "json" };
import outputSchema from "./v2/output.json" with { type: "json" };
import sample from "../examples/attempts.json" with { type: "json" };
import example from "../examples/report.json" with { type: "json" };
import v1Example from "../examples/report.v1.json" with { type: "json" };
import lostSend from "../examples/lost-send.json" with { type: "json" };
import lostSendReport from "../examples/lost-send-report.json" with { type: "json" };
import trialA from "../trials/a.json" with { type: "json" };
import trialB from "../trials/b.json" with { type: "json" };
import { inspectAppLogs, replayReport } from "../sdk.ts";

const ajv = new Ajv2020({ strict: true, ownProperties: true });
const isInput = ajv.compile(inputSchema);
const isOutput = ajv.compile(outputSchema);
const isV1Input = ajv.compile(v1InputSchema);
const isV1Output = ajv.compile(v1OutputSchema);
const uuid = "6f1c2b9e-4d3a-4c58-9b7e-2a1d0f8e5c34";
const base = { attemptId: "a_1-2", elapsedMs: 0.125 };
const rows = [
  { event: "simulation_error", instructionIndex: 255, customCode: 0xffffffff },
  { event: "simulation_succeeded" },
  { event: "simulation_other_error" },
  { event: "send_skipped" },
  { event: "send_uncertain" },
  { event: "send_rejected" },
  { event: "blockhash_observed", lastValidBlockHeight: 0 },
  { event: "rpc_accepted" },
  { event: "deadline_reached" },
  { event: "finalized_height", height: Number.MAX_SAFE_INTEGER },
  { event: "status_missing", historySearched: true },
  { event: "confirmed", execution: "success" },
  { event: "confirmed", execution: "error" },
].map(row => ({ ...base, ...row }));

function cli(value) {
  return spawnSync(process.execPath, ["cli.ts"], {
    cwd: new URL("../", import.meta.url), input: JSON.stringify(value), encoding: "utf8", timeout: 5000,
  });
}

function reject(value) {
  assert.equal(isInput(value), false);
  assert.throws(() => replayReport(value), TypeError);
}

test("the published v2 examples match the SDK, CLI and both schemas", () => {
  for (const [input, report] of [[sample, example], [lostSend, lostSendReport]]) {
    assert.ok(isInput(input));
    const result = cli(input);
    assert.equal(result.status, 0);
    assert.deepEqual(JSON.parse(result.stdout), report);
    assert.deepEqual(replayReport(input), report);
    assert.ok(isOutput(report));
  }
});

test("v1 input keeps its findings in v2, and only the report version changes", () => {
  assert.ok(isV1Input(sample));
  assert.ok(isV1Output(v1Example));
  assert.deepEqual({ ...replayReport(sample), version: 1 }, v1Example);
  for (const row of rows.filter(r => !["send_uncertain", "send_rejected"].includes(r.event))) {
    assert.ok(isV1Input([row]), row.event);
    assert.ok(isV1Output({ ...replayReport([row]), version: 1 }), row.event);
  }
});

test("the frozen v1 schemas reject everything that v2 adds", () => {
  assert.equal(isV1Output(example), false);
  assert.equal(isV1Input([{ ...base, attemptId: uuid, event: "rpc_accepted" }]), false);
  for (const event of ["send_uncertain", "send_rejected"]) {
    assert.equal(isV1Input([{ ...base, event }]), false);
    assert.equal(isV1Output({ ...replayReport([{ ...base, event }]), version: 1 }), false);
  }
});

test("both v2 schemas and the SDK agree on attempt IDs", () => {
  const report = replayReport([{ ...base, event: "rpc_accepted" }]);
  const check = attemptId => [
    isInput([{ ...base, attemptId, event: "rpc_accepted" }]),
    isOutput({ ...report, attempts: [{ ...report.attempts[0], attemptId }] }),
  ];
  for (const id of ["a", "a".repeat(31), uuid, uuid.toUpperCase()]) {
    assert.deepEqual(check(id), [true, true], id);
    assert.equal(replayReport([{ ...base, attemptId: id, event: "rpc_accepted" }]).attempts[0].attemptId, id);
  }
  for (const id of ["", "a".repeat(32), "1".repeat(44), "1".repeat(88), "a".repeat(36), uuid + "\n", uuid.replaceAll("-", "")]) {
    assert.deepEqual(check(id), [false, false], JSON.stringify(id));
    reject([{ ...base, attemptId: id, event: "rpc_accepted" }]);
  }
});

test("both developer trials produce the same report through the CLI and SDK", () => {
  for (const trial of [trialA, trialB]) {
    assert.ok(isInput(trial));
    const result = cli(trial);
    assert.equal(result.status, 0);
    const report = JSON.parse(result.stdout);
    assert.ok(isOutput(report));
    assert.deepEqual(report, replayReport(trial));
  }
});

test("each event accepts only its own fields, including at the numeric boundaries", () => {
  for (const row of rows) {
    assert.ok(isInput([row]), row.event);
    const report = replayReport([row]);
    assert.ok(isOutput(report), row.event);
    for (const field of Object.keys(row)) {
      const partial = { ...row };
      delete partial[field];
      reject([partial]);
    }
    for (const field of ["raw", "height", "customCode", "execution", "historySearched", "__proto__", "constructor", "toString"]) {
      if (!Object.hasOwn(row, field)) reject([{ ...row, [field]: "private" }]);
    }
  }
  assert.ok(isInput([{ ...rows[0], attemptId: "a".repeat(31), elapsedMs: 0, instructionIndex: 0, customCode: 0 }]));
});

test("a bad row rejects the entire batch in both entry points without echoing private input", () => {
  const invalid = [
    null, {}, [], [null],
    ...[
      { attemptId: "a".repeat(32) }, { attemptId: "a\n" }, { elapsedMs: -1 }, { elapsedMs: "1" },
      { event: "other" }, { event: "simulation_error", customCode: 2 ** 32, instructionIndex: 1 },
      { event: "simulation_error", customCode: 1, instructionIndex: 256 },
      { event: "finalized_height", height: 2 ** 53 }, { event: "blockhash_observed", lastValidBlockHeight: -1 },
      { event: "status_missing", historySearched: "false" }, { event: "confirmed", execution: "failed" },
      { event: "rpc_accepted", raw: "private" },
    ].map(row => [...sample, { ...base, event: "send_skipped", ...row }]),
  ];
  for (const value of invalid) {
    reject(value);
    const result = cli(value);
    assert.equal(result.status, 2);
    assert.equal(result.stdout, "");
    assert.doesNotMatch(result.stderr, /private|quote|swap/);
  }
  assert.deepEqual(inspectAppLogs([]), []);
});

test("all five codes validate, including empty evidence and a null next check", () => {
  const batch = [...sample, ...rows.map((row, i) => ({ ...row, attemptId: `test-${i}` }))];
  const result = replayReport(batch);
  assert.ok(isOutput(result));
  assert.deepEqual(new Set(result.attempts.map(r => r.code)),
    new Set(["unknown", "send_skipped", "window_closed", "confirmed", "executed_with_error"]));
  for (const attempt of result.attempts) {
    for (const { index, ...event } of attempt.evidence) {
      const source = batch[index];
      assert.equal(source.attemptId, attempt.attemptId);
      assert.deepEqual(event, { event: source.event, elapsedMs: source.elapsedMs });
    }
  }
});

test("the report schema rejects unknown versions, extensions and invalid citations", () => {
  const attempt = example.attempts[0];
  const citation = attempt.evidence[0];
  for (const value of [
    { ...example, version: 1 }, { ...example, version: 3 }, { ...example, extra: true }, { ...example, attempts: [] },
    ...[
      { ...attempt, raw: "private" }, { ...attempt, code: "failed" }, { ...attempt, nextCheck: false },
      { ...attempt, evidence: [{ ...citation, index: -1 }] },
      { ...attempt, evidence: [{ ...citation, event: "other" }] },
      { ...attempt, evidence: [{ ...citation, raw: "private" }] },
    ].map(row => ({ version: 2, attempts: [row] })),
  ]) assert.equal(isOutput(value), false);
});
