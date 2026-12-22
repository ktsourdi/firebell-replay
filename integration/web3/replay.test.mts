import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  createAttemptMonitor, replayIncident, replayReport, type IncidentRow, type MonitorNotice,
} from "../../sdk.ts";
import { attemptLabel } from "../../example-web3.ts";
import { replayExample } from "./export.mts";
import { blockhash, mockConnection, placeholder, response, RpcError } from "./mock-rpc.mts";

const root = new URL("../../", import.meta.url);
const sample = (name: string) => JSON.parse(readFileSync(new URL("examples/" + name, root), "utf8"));
const history = { searchTransactionHistory: true };
const status = "getSignatureStatuses";

function run(args: string[], input?: string) {
  const result = spawnSync(process.execPath, args, { cwd: root, input, encoding: "utf8", timeout: 10000 });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout;
}

for (const version of ["v3", "v1"] as const) {
  test(`${version} exports the same seven observations and CLI report as Kit`, () => {
    const rows = run(["integration/web3/export.mts", ...(version === "v1" ? ["--legacy"] : [])]);
    assert.deepEqual(JSON.parse(rows), sample("attempts.json"));
    assert.deepEqual(JSON.parse(run(["cli.ts"], rows)), sample("report.json"));
  });

  test(`${version} late confirmation updates only the matching app label`, async () => {
    const rows = await replayExample(version, "late");
    assert.deepEqual(rows, [
      ...sample("attempts.json"),
      { attemptId: "swap", elapsedMs: 65000, event: "confirmed", execution: "success" },
    ]);
    const logs = rows.filter(row => "event" in row);
    assert.equal(attemptLabel(logs.slice(0, 2)), "Not sent");
    assert.throws(() => attemptLabel(logs), /separately/);
    const swap = logs.slice(2);
    assert.deepEqual([3, 4, 5, 6].map(end => attemptLabel(swap.slice(0, end))), [
      "Checking status", "Check history", "Reconcile attempt", "Confirmed",
    ]);
  });

  test(`${version} captures a transport failure separately from the next successful history miss`, async () => {
    const rows = await replayExample(version, "incident");
    assert.throws(() => replayReport(rows), TypeError);
    const { notices, outcomes } = replayIncident(rows);
    assert.deepEqual(notices.map(n => [n.at, n.trigger]), [
      [1, "send_skipped"], [4, "deadline_reached"], [5, "window_closed"],
      [6, "status_lookup_failed"], [7, "history_miss"], [8, "confirmed"],
    ]);
    assert.deepEqual(outcomes, [
      { attemptId: "quote", code: "send_skipped", evidence: [0, 1] },
      { attemptId: "swap", code: "confirmed", evidence: [8] },
    ]);
    assert.doesNotMatch(JSON.stringify(rows), /transport interruption|program output|1{32}/);
  });

  test(`${version} accepts context-wrapped bounds and preserves a finalized execution error`, async () => {
    const { connection, done, calls } = mockConnection(version,
      ["getLatestBlockhash", response({ blockhash, lastValidBlockHeight: 20 })],
      ["getBlockHeight", 21],
      [status, response([null])],
      [status, response([{
        slot: 120, confirmations: null, confirmationStatus: "finalized",
        err: { InstructionError: [2, { Custom: 8123 }] },
      }])],
    );
    const notices: MonitorNotice[] = [];
    const attempt = createAttemptMonitor("a", { now: () => 0, onNotice: n => { notices.push(n); } });
    const latest = await connection.getLatestBlockhashAndContext();
    assert.equal(typeof latest.value.lastValidBlockHeight, version === "v1" ? "number" : "bigint");
    attempt.blockhash(latest);
    attempt.rpcAccepted();
    attempt.blockHeight(await connection.getBlockHeight("finalized"), "finalized");
    const lookup = async (searchTransactionHistory: boolean) =>
      connection.getSignatureStatuses([placeholder], { searchTransactionHistory });
    const recent = lookup(false);
    assert.equal(await attempt.watchStatus(recent, false), await recent);
    const result = await lookup(true);
    attempt.signatureStatus(result, true);
    done();
    assert.deepEqual(calls.slice(2).map(c => c.params), [
      [[placeholder], { searchTransactionHistory: false }], [[placeholder], history],
    ]);
    assert.deepEqual(notices.map(n => n.kind === "diagnosis" ? n.trigger : n.kind),
      ["window_closed", "executed_with_error"]);
    assert.equal(attemptLabel(attempt.snapshot()), "Execution error");
    assert.doesNotMatch(JSON.stringify([attempt.snapshot(), notices]), /8123|InstructionError|1{32}/);
  });

  test(`${version} a status without commitment separates two transport failures without proving execution`, async () => {
    const { connection, done } = mockConnection(version,
      [status, response([{ slot: 120, confirmations: null, err: null }])],
    );
    const rows: IncidentRow[] = [];
    const notices: MonitorNotice[] = [];
    const attempt = createAttemptMonitor("a", {
      onObservation: row => { rows.push(row); }, onNotice: n => { notices.push(n); },
    });
    attempt.statusLookupFailed(true);
    attempt.signatureStatus(await connection.getSignatureStatus(placeholder, history), true);
    attempt.statusLookupFailed(true);
    done();
    assert.deepEqual(attempt.snapshot(), []);
    assert.deepEqual(rows[1], { kind: "status_indeterminate", attemptId: "a" });
    assert.deepEqual(notices.map(n => n.kind), ["status_lookup_failed", "status_lookup_failed"]);
    assert.deepEqual(replayIncident(rows).notices.map(n => n.at), [0, 2]);
  });

  test(`${version} preserves rejection identity and resets failure suppression only after a response`, async () => {
    const error = Error("private RPC failure");
    const { connection, calls, done } = mockConnection(version,
      [status, error], [status, error],
      [status, response([{ slot: 123, confirmations: 0, confirmationStatus: "processed", err: null }])],
      [status, error],
    );
    const rows: IncidentRow[] = [];
    const notices: MonitorNotice[] = [];
    const attempt = createAttemptMonitor("a", {
      onObservation: row => { rows.push(row); }, onNotice: n => { notices.push(n); },
    });
    const lookup = async () => connection.getSignatureStatus(placeholder, history);
    const check = () => attempt.watchStatus(lookup(), history.searchTransactionHistory);
    for (let i = 0; i < 2; i++) await assert.rejects(check(), e => e === error);
    const pending = lookup();
    assert.equal(await attempt.watchStatus(pending, true), await pending);
    await assert.rejects(check(), e => e === error);
    done();
    for (const call of calls) assert.deepEqual(call.params, [[placeholder], history]);
    assert.deepEqual(attempt.snapshot(), []);
    assert.deepEqual(notices.map(n => n.kind), ["status_lookup_failed", "status_lookup_failed"]);
    assert.deepEqual(replayIncident(rows).notices.map(n => n.at), [0, 3]);
    assert.doesNotMatch(JSON.stringify([rows, notices]), /private|1{32}/);
  });

  test(`${version} separates an answered send from one that lost its response`, async () => {
    const preflight = new RpcError({
      code: -32002, message: "private simulation failure", data: { err: "BlockhashNotFound", logs: [] },
    });
    // v3 wraps several of these in SendTransactionError as well, so the class alone proves nothing.
    const lost = [
      new DOMException("private timeout", "TimeoutError"), new DOMException("private abort", "AbortError"),
      new TypeError("fetch failed"), Object.assign(new Error("socket hang up"), { code: "ECONNRESET" }),
    ];
    const { connection, done, SendTransactionError } = mockConnection(version,
      ["sendTransaction", preflight], ...lost.map(error => ["sendTransaction", error] as [string, unknown]));
    const attempt = createAttemptMonitor("a", { now: () => 0, onNotice() {} });
    for (let i = 0; i <= lost.length; i++) {
      await assert.rejects(connection.sendRawTransaction(new Uint8Array(4)), error => {
        // Keep this rule in sync with docs/web3.md.
        if (error instanceof SendTransactionError && Array.isArray(error.logs)) attempt.sendRejected();
        else attempt.sendUncertain();
        return true;
      });
    }
    done();
    assert.deepEqual(attempt.snapshot().map(row => row.event), ["send_rejected", ...lost.map(() => "send_uncertain")]);
    assert.doesNotMatch(JSON.stringify(attempt.snapshot()), /private/);
  });
}

test("the exporter rejects incompatible flags without echoing user input", () => {
  for (const args of [["--incident", "--late-confirmation"], ["--private-value"]]) {
    const result = spawnSync(process.execPath, ["integration/web3/export.mts", ...args], { cwd: root, encoding: "utf8" });
    assert.equal(result.status, 2);
    assert.equal(result.stdout, "");
    assert.doesNotMatch(result.stderr, /private-value/);
  }
});
