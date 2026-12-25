import { readFileSync } from "node:fs";
import { replay, type Observation } from "../index.ts";
import { replayIncident, type IncidentRow } from "../sdk.ts";

// The viewer starts at the decision point. The CLI defaults to the full case.
export const recipes = [
  { id: "timeout", title: "App timeout", question: "Did the transaction fail when the app stopped waiting?", focus: 1 },
  { id: "retry", title: "Retry confirmed", question: "Did the original attempt also execute?", focus: 3 },
  { id: "simulation", title: "Simulation error", question: "Does Custom 6001 mean the app skipped submission?", focus: 0 },
  { id: "expiry", title: "Blockhash expiry", question: "Is the blockhash expired at its last valid height?", focus: 2 },
  { id: "rpc", title: "Conflicting RPC results", question: "Which status can the app trust?", focus: 1 },
  { id: "wallet", title: "Wallet rejection", question: "Did the user explicitly decline the signature request?", focus: 1 },
  { id: "lost", title: "Lost send response", question: "Did the send fail when the app got no response?", focus: 1 },
  { id: "lost-expired", title: "Lost response, expired", question: "Does an empty history after expiry prove it never ran?", focus: 2 },
  { id: "lost-retry", title: "Lost response, then retry", question: "Can the app offer Try again after a network error?", focus: 1 },
] as const;

export type Recipe = typeof recipes[number];
type Row = IncidentRow | Observation;
type Frame = {
  outcomes: { attemptId: string; code: string | null; evidence: number[] }[];
  trigger: string | null;
  finding: string;
  next: string;
};

// These are sample app decisions for these fixtures. Only the observations
// visible at this step can influence them. The SDK supplies the actual codes.
function incidentFrame(rows: IncidentRow[]): Frame {
  const { outcomes, notices } = replayIncident(rows);
  const last = rows.at(-1)!;
  const trigger = notices.find(n => n.at === rows.length - 1)?.trigger ?? null;
  const describe = (finding: string, next: string) => ({ outcomes, trigger, finding, next });
  const [first, second] = outcomes;
  const diagnosis = notices.findLast(n => n.attemptId === first.attemptId && "code" in n);
  if (diagnosis?.trigger === "conflict") {
    return describe("One ID has incompatible execution results. Its outcome is unresolved.",
      "Hold the receipt. Check the two cited rows against the signature mapping and split any mixed attempts.");
  }
  if (second) {
    if (first.code === "confirmed" && second.code === "confirmed") {
      return describe("Both attempts report success. A duplicate effect is possible.",
        "Check each signature against the order and reconcile both effects before any further action.");
    }
    if (second.code === "confirmed" && first.code === "unknown") {
      return describe(`${second.attemptId} confirmed. The original attempt ${first.attemptId} is still unresolved.`,
        `Check ${first.attemptId} using its own signature. Keep the two attempts separate in the order record.`);
    }
    if (first.code !== "unknown" || second.code !== "unknown") throw new Error("Missing retry guidance.");
    return describe("A second attempt exists. Neither outcome is settled.",
      "Track both signatures independently. Keep the original attempt open.");
  }
  if (first.code === "confirmed") {
    return describe("The matching status reports successful execution.",
      "Update this attempt’s receipt. Keep the original observation times for debugging.");
  }
  if (first.code === "send_skipped") {
    const simulation = rows[first.evidence[0]];
    if (!("event" in simulation) || simulation.event !== "simulation_error") throw new Error("Missing custom error.");
    return describe("The app explicitly skipped submission after the simulation error.",
      `Find the program at instruction index ${simulation.instructionIndex} and check its definition of Custom ${simulation.customCode}.`);
  }
  if (first.code === "window_closed") {
    return diagnosis?.trigger === "history_miss"
      ? describe("The window closed and a later history search found no status. Execution is still unknown.",
        "Reconcile the original attempt with the order record. A missing status cannot authorize a resend.")
      : describe("Finalized height passed the limit. The earlier execution outcome is still unknown.",
        "Check the original signature with transaction history enabled after observing closure.");
  }
  if ("kind" in last && last.kind === "status_lookup_failed") {
    return describe("The RPC request failed. It returned no usable status.",
      "Keep the attempt open and obtain a successful status lookup for the same signature.");
  }
  if ("kind" in last) throw new Error("Missing cookbook guidance for this marker.");
  switch (last.event) {
    case "status_missing":
      return describe("The RPC answered successfully with a null status. Execution is unresolved.",
        "Check the signature mapping and look for a confirmed or finalized result.");
    case "finalized_height": {
      const bound = rows.find(row => "event" in row && row.event === "blockhash_observed");
      if (!bound || !("lastValidBlockHeight" in bound)) throw new Error("Missing blockhash bound.");
      const relation = last.height === bound.lastValidBlockHeight ? "equals" : "is below";
      return describe(`The finalized height ${relation} the limit. This observation does not prove expiry.`,
        "Look for a finalized height strictly above the recorded limit.");
    }
    case "blockhash_observed":
      return describe("The app recorded a validity limit. Submission is unknown.",
        "Verify this is the blockhash used for this attempt and look for RPC acceptance.");
    case "simulation_error":
      return describe(`Instruction ${last.instructionIndex} returned Custom ${last.customCode} during simulation. The send decision is unknown.`,
        "Look for an explicit send or skip decision before concluding what the app did.");
    case "deadline_reached":
      return describe("The app stopped waiting. Execution is still unknown.",
        "Keep this attempt open. Check the same signature for confirmation before considering a retry.");
    case "rpc_accepted":
      return describe("The RPC accepted the submission. Confirmation is still unknown.",
        "Follow the status of the signature returned for this attempt.");
    case "send_uncertain":
      return describe("The send response was lost. The transaction may have been sent.",
        "Keep the attempt open and look up the signature the app saved before sending.");
    default:
      throw new Error("Missing cookbook guidance for this event.");
  }
}

function walletFrame(rows: Observation[]): Frame {
  const { outcome } = replay(rows);
  const declined = outcome === "declined";
  return {
    outcomes: [{ attemptId: "wallet", code: outcome, evidence: [rows.length - 1] }],
    trigger: null,
    finding: declined ? "The wallet explicitly declined this request before signing." : "No wallet decision is recorded yet.",
    next: declined ? "Stop this attempt. There is no signature to look up. Let the user decide whether to start again."
      : "Wait for an explicit wallet response. Silence alone cannot establish rejection.",
  };
}

export function loadRecipe(recipe: Recipe) {
  const raw = readFileSync(new URL(`./fixtures/${recipe.id}.json`, import.meta.url), "utf8");
  const rows: Row[] = JSON.parse(raw);
  const frames = rows.map((_, i) => recipe.id === "wallet"
    ? walletFrame(rows.slice(0, i + 1) as Observation[])
    : incidentFrame(rows.slice(0, i + 1) as IncidentRow[]));
  const events = rows.map(row => {
    const attemptId = "attemptId" in row ? row.attemptId : "wallet";
    const elapsedMs = "atMs" in row ? row.atMs : "elapsedMs" in row ? row.elapsedMs : null;
    const name = "event" in row ? row.event : row.kind;
    const detail = Object.entries(row)
      .filter(([key]) => !["kind", "atMs", "event", "attemptId", "elapsedMs"].includes(key))
      .map(([key, value]) => `${key}=${value}`).join(" · ");
    return { attemptId, elapsedMs, name, detail };
  });
  const format = recipe.id === "wallet" ? "Wallet timeline" : recipe.id === "rpc" ? "Incident" : "Replay v2";
  return { ...recipe, format, raw, frames, events };
}
