import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";

const cli = join(import.meta.dirname, "regression.ts");
const sample = readFileSync(new URL("./examples/attempts.json", import.meta.url), "utf8");
const filename = "incident.test.mjs";

function sandbox(t: TestContext) {
  const cwd = mkdtempSync(join(tmpdir(), "firebell-regression-"));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  // Node skips nested test runs if they inherit the parent test context.
  const { NODE_TEST_CONTEXT, ...env } = process.env;
  const run = (args: string[], input = "") =>
    spawnSync(process.execPath, args, { cwd, env, input, encoding: "utf8", timeout: 10000 });
  return { cwd, run, file: join(cwd, filename) };
}

test("generated regression runs offline and fails when the expected finding changes", t => {
  const { cwd, file, run } = sandbox(t);
  const sdk = new URL("./sdk.ts", import.meta.url).href;
  writeFileSync(join(cwd, "sdk.ts"), `export * from ${JSON.stringify(sdk)};\n`);
  const result = run([cli, filename], sample);
  assert.equal(result.status, 0, result.stderr);
  const source = readFileSync(file, "utf8");
  assert.doesNotMatch(source, /\b(quote|swap)\b/);
  assert.match(source, /attempt-1/);
  assert.match(source, /attempt-2/);
  assert.match(source, /window_closed/);
  const pass = run(["--test", filename]);
  assert.equal(pass.status, 0, pass.stdout + pass.stderr);

  writeFileSync(file, source.replaceAll("window_closed", "confirmed"));
  const fail = run(["--test", filename]);
  assert.equal(fail.status, 1, fail.stdout + fail.stderr);
  assert.match(fail.stdout + fail.stderr, /ERR_ASSERTION|AssertionError/);
});

test("package mode imports the installed SDK and refuses to replace an existing test", t => {
  const { file, run } = sandbox(t);
  assert.equal(run([cli, "--package", filename], sample).status, 0);
  const source = readFileSync(file, "utf8");
  assert.match(source, /@ktsourdi\/firebell-replay/);
  assert.equal(run([cli, filename], sample).status, 2);
  assert.equal(readFileSync(file, "utf8"), source);
});

test("losing a history miss fails the test even when both attempts still confirm", t => {
  const { cwd, run } = sandbox(t);
  const path = join(cwd, "sdk.ts");
  const sdk = JSON.stringify(new URL("./sdk.ts", import.meta.url).href);
  const input = readFileSync(new URL("./examples/incident.json", import.meta.url), "utf8");
  writeFileSync(path, `export * from ${sdk};\n`);
  assert.equal(run([cli, filename], input).status, 0);
  assert.equal(run(["--test", filename]).status, 0);
  // Simulate an SDK update dropping just the intermediate notice.
  writeFileSync(path, `
    import { replayIncident as replay } from ${sdk};
    export function replayIncident(rows) {
      const { notices, outcomes } = replay(rows);
      return { notices: notices.filter(n => n.trigger !== "history_miss"), outcomes };
    }
  `);
  const fail = run(["--test", filename]);
  assert.equal(fail.status, 1, fail.stdout + fail.stderr);
  assert.match(fail.stdout + fail.stderr, /history_miss/);
});

test("invalid generation leaves no test or private data in diagnostics", t => {
  const { cwd, run } = sandbox(t);
  mkdirSync(join(cwd, "nested"));
  const rows = JSON.parse(sample);
  const invalid = JSON.stringify([...rows, { ...rows[0], raw: "secret" }]);
  const cases: [string, ...string[]][] = [
    ["[]", filename], ['[{"secret":', filename], [invalid, filename],
    [" ".repeat(1024 * 1024) + sample, filename], [sample, "--unknown", filename],
    [sample, "wrong.mjs"], [sample, "nested/" + filename],
  ];
  for (const [input, ...args] of cases) {
    const result = run([cli, ...args], input);
    assert.equal(result.status, 2);
    assert.doesNotMatch(result.stdout + result.stderr, /secret|quote|swap/);
  }
  assert.deepEqual(readdirSync(cwd, { recursive: true }), ["nested"]);
});
