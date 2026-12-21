import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { replayReport } from "../sdk.ts";
import { roundsFor, toCsv } from "./protocol.mjs";
import { summarize } from "./summary.mjs";

const read = file => readFileSync(new URL(file, import.meta.url), "utf8");
function bundle(page) {
  const html = read("../dist/firebell-" + page + ".html").replaceAll(/\r\n?/g, "\n");
  return { html, script: html.match(/<script>([\s\S]*?)<\/script>/)?.[1] };
}

for (const page of ["trial", "results"]) test(page + " permits only the embedded script and blocks external connections", () => {
  const { html, script } = bundle(page);
  assert.equal(html.match(/<script\b/gi)?.length, 1);
  assert.ok(script);
  const policy = html.slice(0, html.indexOf("<script>"))
    .match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)"/i)?.[1];
  assert.ok(policy);
  const directives = policy.split(";").map(part => part.trim());
  const digest = createHash("sha256").update(script).digest("base64");
  assert.deepEqual(directives.filter(d => d.startsWith("script-src")), [`script-src 'sha256-${digest}'`]);
  assert.ok(directives.includes("default-src 'none'"));
  assert.ok(directives.every(d => !d.startsWith("connect-src") || d === "connect-src 'none'"));
});

test("the standalone cases, replay reports, round order and CSV match the source modules", () => {
  const { script } = bundle("trial");
  // Return the compiled API at the boundary before the DOM handlers run.
  const boundary = "// Browser entry point";
  assert.ok(script.includes(boundary));
  const bundled = runInNewContext(script.replace(boundary,
    "return { cases, replayReport, roundsFor, toCsv };"), {}, { timeout: 1000 });
  for (const id of ["A", "B"]) {
    const rows = JSON.parse(read("./" + id.toLowerCase() + ".json"));
    assert.deepEqual(structuredClone(bundled.cases[id]), rows);
    assert.deepEqual(structuredClone(bundled.replayReport(bundled.cases[id])), replayReport(rows));
  }
  for (const session of [1, 2, 3, 4]) {
    const plan = roundsFor(session);
    assert.deepEqual(structuredClone(bundled.roundsFor(session)), plan);
    const records = plan.map((round, i) => ({
      ...round, session, setup_seconds: i === 0 ? 20 : null, round_seconds: 45,
      manual_checks: 2, replay_runs: Number(round.mode === "replay"),
      correct_out_of_2: 2, unsafe_claim: false, timeout: false,
    }));
    assert.equal(bundled.toCsv(records), toCsv(records));
  }
});

test("the results page accepts the trial export without embedding the replay SDK", () => {
  const { script } = bundle("results");
  const boundary = "// Browser entry point";
  assert.ok(script.includes(boundary));
  assert.doesNotMatch(script, /replayReport/);
  const analyze = runInNewContext(script.replace(boundary, "return summarize;"), {}, { timeout: 1000 });
  const csv = toCsv(roundsFor(1).map((round, i) => ({
    ...round, session: 1, setup_seconds: i === 0 ? 9 : null, round_seconds: i ? 111 : 100,
    manual_checks: 3, replay_runs: i, correct_out_of_2: 2, unsafe_claim: false, timeout: false,
  })));
  assert.deepEqual(structuredClone(analyze([csv])), summarize([csv]));
  assert.throws(() => analyze([csv, csv]), /Duplicate/);
});
