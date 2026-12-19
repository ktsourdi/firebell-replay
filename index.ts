const kinds = [
  "started",
  "requested",
  "signed",
  "submitted",
  "timeout",
  "confirmed",
  "declined",
] as const;

export type EventKind = (typeof kinds)[number];
export type Observation = { readonly atMs: number; readonly kind: EventKind };
export type Outcome = "pending" | "submitted" | "unknown" | "confirmed" | "declined";
export type Scenario = "timeout" | "declined";

export const scenarios: Record<Scenario, readonly Observation[]> = {
  timeout: [
    { atMs: 0, kind: "started" },
    { atMs: 1240, kind: "signed" },
    { atMs: 1530, kind: "submitted" },
    { atMs: 6530, kind: "timeout" },
    { atMs: 8420, kind: "confirmed" },
  ],
  declined: [
    { atMs: 0, kind: "started" },
    { atMs: 320, kind: "requested" },
    { atMs: 2040, kind: "declined" },
  ],
};

/** Replay the observations for one swap attempt, in elapsed-time order. */
export function replay(observations: readonly Observation[]): {
  events: readonly Observation[];
  outcome: Outcome;
} {
  const events: Observation[] = [];
  const seen = new Set<EventKind>();
  let previousMs = 0;
  let outcome: Outcome = "pending";

  for (const { atMs, kind } of observations) {
    if (!Number.isFinite(atMs) || atMs < previousMs) {
      throw new RangeError("Expected finite, nonnegative times in ascending order.");
    }
    if (!kinds.includes(kind)) throw new TypeError("Unknown observation kind.");
    previousMs = atMs;
    events.push({ atMs, kind });
    seen.add(kind);
    if (kind === "submitted") outcome = "submitted";
    if (kind === "timeout") outcome = "unknown";
  }

  // An explicit wallet decline is only possible before this attempt was signed.
  if (seen.has("declined")) {
    if (seen.has("signed") || seen.has("submitted") || seen.has("confirmed")) {
      throw new Error("A declined signature request and a signed swap need separate attempts.");
    }
    outcome = "declined";
  }
  // A local deadline cannot invalidate an observed chain confirmation.
  if (seen.has("confirmed")) outcome = "confirmed";
  return { events, outcome };
}
