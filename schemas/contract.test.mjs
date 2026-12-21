import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import Ajv2020 from "ajv/dist/2020.js";
import inputSchema from "./v1/input.json" with { type: "json" };
import outputSchema from "./v1/output.json" with { type: "json" };
import sample from "../examples/attempts.json" with { type: "json" };
import example from "../examples/report.json" with { type: "json" };
import trialA from "../trials/a.json" with { type: "json" };
import trialB from "../trials/b.json" with { type: "json" };
import { inspectAppLogs, replayReport } from "../sdk.ts";

const ajv = new Ajv2020({ strict: true, ownProperties: true });
const isInput = ajv.compile(inputSchema);
const isOutput = ajv.compile(outputSchema);
const base = { attemptId: "a_1-2", elapsedMs: 0.125 };
const rows = [
  { event: "simulation_error", instructionIndex: 255, customCode: 0xffffffff },
  { event: "simulation_succeeded" },
  { event: "simulation_other_error" },
  { event: "send_skipped" },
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

test("the published v1 example matches the SDK, CLI and both schemas", () => {
  assert.ok(isInput(sample));
  const result = cli(sample);
  assert.equal(result.status, 0);
  assert.deepEqual(JSON.parse(result.stdout), example);
  assert.deepEqual(replayReport(sample), example);
  assert.ok(isOutput(example));
});

test("both developer trials produce the same v1 report through the CLI and SDK", () => {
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
    { ...example, version: 2 }, { ...example, extra: true }, { ...example, attempts: [] },
    ...[
      { ...attempt, raw: "private" }, { ...attempt, code: "failed" }, { ...attempt, nextCheck: false },
      { ...attempt, evidence: [{ ...citation, index: -1 }] },
      { ...attempt, evidence: [{ ...citation, event: "other" }] },
      { ...attempt, evidence: [{ ...citation, raw: "private" }] },
    ].map(row => ({ version: 1, attempts: [row] })),
  ]) assert.equal(isOutput(value), false);
});
