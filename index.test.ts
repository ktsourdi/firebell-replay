import assert from "node:assert/strict";
import test from "node:test";
import { replay, scenarios, type Observation } from "./index.ts";

test("the app's deadline leaves the swap unresolved until confirmation", () => {
  const { timeout } = scenarios;
  const outcomes = Array.from({ length: timeout.length + 1 }, (_, count) =>
    replay(timeout.slice(0, count)).outcome,
  );
  assert.deepEqual(outcomes, [
    "pending", "pending", "pending", "submitted", "unknown", "confirmed",
  ]);
  assert.deepEqual(replay(timeout).events.slice(-2), [
    { atMs: 6530, kind: "timeout" },
    { atMs: 8420, kind: "confirmed" },
  ]);
});

test("a wallet request needs an explicit decline and produces no signature", () => {
  const { declined } = scenarios;
  assert.equal(replay(declined.slice(0, -1)).outcome, "pending");
  assert.deepEqual(replay(declined), {
    outcome: "declined",
    events: [
      { atMs: 0, kind: "started" },
      { atMs: 320, kind: "requested" },
      { atMs: 2040, kind: "declined" },
    ],
  });
});

test("a later app timeout preserves an observed confirmation", () => {
  const result = replay([...scenarios.timeout, { atMs: 9000, kind: "timeout" }]);
  assert.equal(result.outcome, "confirmed");
  assert.equal(result.events.length, 6);
});

test("conflicting attempts cannot share one timeline", () => {
  assert.throws(
    () => replay([...scenarios.declined, { atMs: 3000, kind: "signed" }]),
    /separate attempts/,
  );
});

test("only elapsed times and observation kinds enter the timeline", () => {
  const observation = { atMs: 200, kind: "submitted", extra: "discard" } as const;
  const result = replay([observation]);
  assert.deepEqual(result.events, [{ atMs: 200, kind: "submitted" }]);
  assert.equal(observation.extra, "discard");
});

test("invalid or out-of-order observations are rejected", () => {
  for (const atMs of [NaN, Infinity, -1, 100]) {
    assert.throws(
      () => replay([{ kind: "started", atMs: 200 }, { kind: "signed", atMs }]),
      RangeError,
    );
  }
  assert.throws(() => replay([{ kind: "invalid", atMs: 0 } as unknown as Observation]), TypeError);
});
