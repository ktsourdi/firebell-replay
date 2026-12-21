import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { parseAppLogs, replayReport } from "../sdk.ts";

for (const [file, closed, unresolved] of [
  ["a.json", "fern", "elm"],
  ["b.json", "pine", "ash"],
]) {
  test(`${file} separates expiry from equality without resolving execution`, () => {
    const rows = parseAppLogs(JSON.parse(readFileSync(new URL(file, import.meta.url), "utf8")));
    const reports = replayReport(rows).attempts;
    assert.equal(reports.length, 2);
    for (const id of [closed, unresolved]) {
      const [bound, sent, timeout, height, miss] = rows.filter(row => row.attemptId === id);
      assert.ok(bound.event === "blockhash_observed" && height.event === "finalized_height");
      assert.equal(sent.event, "rpc_accepted");
      assert.equal(timeout.event, "deadline_reached");
      assert.ok(miss.event === "status_missing" && miss.historySearched && miss.elapsedMs > height.elapsedMs);
      assert.equal(height.height - bound.lastValidBlockHeight, id === closed ? 1 : 0);

      const report = reports.find(r => r.attemptId === id);
      assert.ok(report);
      assert.equal(report.code, id === closed ? "window_closed" : "unknown");
      assert.deepEqual(report.evidence.map(e => e.event),
        ["blockhash_observed", "rpc_accepted", "finalized_height", "status_missing"]);
      assert.ok(report.detail.includes(String(height.height)));
      assert.ok(report.detail.includes(String(bound.lastValidBlockHeight)));
      if (id === unresolved) assert.match(report.detail, /equal/);
      for (const e of report.evidence) {
        assert.equal(rows[e.index].attemptId, id);
        assert.equal(rows[e.index].event, e.event);
        assert.equal(rows[e.index].elapsedMs, e.elapsedMs);
      }
    }
  });
}
