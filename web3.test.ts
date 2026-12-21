import assert from "node:assert/strict";
import test from "node:test";
import { createAttemptMonitor, inspectAppLogs, type IncidentRow, type MonitorNotice } from "./sdk.ts";

function setup() {
  const rows: IncidentRow[] = [];
  const notices: MonitorNotice[] = [];
  const monitor = createAttemptMonitor("swap", {
    now: () => 0, onObservation: row => rows.push(row), onNotice: notice => notices.push(notice),
  });
  return { monitor, rows, notices };
}

test("direct and wrapped blockhash limits require a strictly greater finalized height", () => {
  for (const lastValidBlockHeight of [20, 20n]) {
    const hash = { blockhash: "private-hash", lastValidBlockHeight };
    for (const response of [hash, { value: hash }]) {
      const { monitor, rows, notices } = setup();
      monitor.blockhash(response);
      monitor.rpcAccepted();
      monitor.blockHeight(20, "finalized");
      monitor.blockHeight(21, "confirmed");
      assert.equal(inspectAppLogs(monitor.snapshot())[0].code, "unknown");
      monitor.blockHeight(21, "finalized");
      monitor.signatureStatus({ value: null }, true);
      monitor.signatureStatus({ value: { confirmationStatus: "confirmed", err: null } }, false);
      assert.deepEqual(notices.map(n => n.kind === "diagnosis" && n.trigger),
        ["window_closed", "history_miss", "confirmed"]);
      assert.doesNotMatch(JSON.stringify({ rows, notices }), /private-hash/);
    }
  }
});

test("invalid heights never enter the monitor", () => {
  const { monitor, rows } = setup();
  for (const height of [-1, 0.1, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1, 2n ** 53n]) {
    monitor.blockhash({ lastValidBlockHeight: height });
    monitor.blockhash({ value: { lastValidBlockHeight: height } });
    monitor.blockHeight(height, "finalized");
  }
  assert.deepEqual(rows, []);
  assert.deepEqual(monitor.snapshot(), []);
});

test("missing commitment, processed status and ambiguous batches cannot confirm a send", () => {
  const { monitor, rows, notices } = setup();
  const legacy = { slot: 42, confirmations: null, err: null };
  const success = { ...legacy, confirmationStatus: "finalized" } as const;
  for (const value of [legacy, [], [success, null], [null, success]]) {
    monitor.signatureStatus({ value }, true);
  }
  monitor.signatureStatus({ value: { ...legacy, confirmationStatus: "processed" } }, true);
  assert.deepEqual(rows, [
    { kind: "status_indeterminate", attemptId: "swap" },
    { kind: "status_processed", attemptId: "swap" },
  ]);
  assert.deepEqual(monitor.snapshot(), []);
  assert.deepEqual(notices, []);
});

test("a single execution error passes through unchanged but only its category is recorded", async () => {
  const { monitor, rows, notices } = setup();
  const response = { value: {
    confirmationStatus: "confirmed", signature: "private-signature", logs: ["private-log"],
    err: { InstructionError: [0, "private-error"] },
  } } as const;
  assert.equal(await monitor.watchStatus(Promise.resolve(response), true), response);
  assert.deepEqual(rows, [{ attemptId: "swap", elapsedMs: 0, event: "confirmed", execution: "error" }]);
  assert.deepEqual(monitor.snapshot(), rows);
  assert.ok(notices[0]?.kind === "diagnosis" && notices[0].report.code === "executed_with_error");
  assert.doesNotMatch(JSON.stringify(notices), /private/);
});
