import assert from "node:assert/strict";
import test from "node:test";
import { diagnose, fixtures, type Observation } from "./evidence.ts";

const [simulation, skip] = fixtures.simulation;
const [blockhash, sent, height, history] = fixtures.expiry;

test("simulation identifies the instruction but only the app can report skipping send", () => {
  const alone = diagnose([simulation]);
  assert.equal(alone.code, "unknown");
  assert.match(alone.detail, /Instruction 2 returned Custom 6001/);
  assert.deepEqual(diagnose(fixtures.simulation), {
    code: "send_skipped",
    title: "Send skipped after simulation error",
    detail: "Instruction 2 returned Custom 6001. The app explicitly skipped send.",
  });
  assert.equal(diagnose([skip, simulation]).title, "Send skipped");
  assert.equal(diagnose([simulation, skip, sent]).code, "unknown");
});

test("an RPC signature, timeout or null history result alone leaves the outcome open", () => {
  const timeout = { kind: "timeout" } as const;
  for (const events of [[], [timeout], [sent], [history], [sent, timeout, history]]) {
    assert.equal(diagnose(events).code, "unknown");
  }
});

test("a missing bound, missing send, equal height or weaker commitment cannot close the window", () => {
  assert.equal(diagnose([sent, height, history]).code, "unknown");
  assert.equal(diagnose([blockhash, height, history]).code, "unknown");
  for (const blockHeight of [312449, 312450]) {
    assert.equal(diagnose([blockhash, sent, { ...height, blockHeight }, history]).code, "unknown");
  }
  assert.equal(diagnose([blockhash, sent, { ...height, commitment: "confirmed" }, history]).code, "unknown");
});

test("a historical miss after the validity window closes leaves execution unresolved", () => {
  assert.deepEqual(diagnose(fixtures.expiry), {
    code: "window_closed",
    title: "Validity window closed",
    detail: "Finalized block height 312451 exceeded 312450. No confirmation observed in the subsequent history lookup.",
  });
});

test("a stale or recent-only lookup cannot stand in for a subsequent history search", () => {
  const recent = { ...history, searchTransactionHistory: false };
  for (const events of [[blockhash, sent, height], [blockhash, sent, history, height], [blockhash, sent, height, recent]]) {
    const result = diagnose(events);
    assert.equal(result.code, "window_closed");
    assert.match(result.detail, /subsequent history lookup is needed/);
  }
});

test("later chain evidence resolves uncertainty even after timeout or window closure", () => {
  const status = (confirmationStatus: "processed" | "confirmed" | "finalized", err: null | string = null): Observation =>
    ({ ...history, status: { confirmationStatus, err } });
  assert.equal(diagnose([sent, status("processed")]).code, "unknown");
  assert.equal(diagnose([sent, { kind: "timeout" }, status("confirmed")]).code, "confirmed");
  assert.equal(diagnose([...fixtures.expiry, status("finalized")]).code, "confirmed");
  assert.equal(diagnose([...fixtures.expiry, status("confirmed", "AccountNotFound")]).code, "executed_with_error");
});
