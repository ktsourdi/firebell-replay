import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import { inspectAppLogs } from "./sdk.ts";

const sample = readFileSync(new URL("./examples/attempts.json", import.meta.url), "utf8");

function run(input: string, ...args: string[]) {
  return spawnSync(process.execPath, ["cli.ts", ...args], { input, encoding: "utf8", timeout: 5000 });
}

test("CLI emits a single versioned JSON result identical to the SDK", () => {
  const result = run(sample);
  assert.equal(result.status, 0);
  const output = JSON.parse(result.stdout);
  assert.deepEqual(output, { version: 2, attempts: inspectAppLogs(JSON.parse(sample)) });
  assert.deepEqual(output.attempts.map((row: { code: string }) => row.code), ["send_skipped", "window_closed"]);
});

test("CLI fails closed with no partial output or private input in errors", () => {
  const privateRecord = { attemptId: "a", elapsedMs: 1, event: "rpc_accepted", raw: "secret" };
  for (const input of ["", "[]", "{}", "secret", '[{"secret":', JSON.stringify([...JSON.parse(sample), privateRecord])]) {
    const result = run(input);
    assert.equal(result.status, 2);
    assert.equal(result.stdout, "");
    assert.doesNotMatch(result.stderr, /secret|quote|swap/);
  }
  assert.match(run(JSON.stringify([privateRecord])).stderr, /index 0/);
});

test("CLI refuses extra arguments and JSON past the byte limit", () => {
  assert.equal(run(sample, "ignored-input.json").status, 2);
  assert.equal(run(" ".repeat(1024 * 1024) + sample).status, 2);
});
