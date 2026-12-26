import { createPrivateKey, createPublicKey } from "node:crypto";

export type CheckOutcome = "succeeded" | "execution_error" | "unsettled" | "not_found" | "lookup_failed";
export interface CheckResult {
  signature: string;
  outcome: CheckOutcome;
  slot: number | null;
  confirmationStatus: "processed" | "confirmed" | "finalized" | null;
  err: unknown;
}
export const clusters = {
  mainnet: { url: "https://api.mainnet-beta.solana.com", genesis: "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d" },
  devnet: { url: "https://api.devnet.solana.com", genesis: "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG" },
  testnet: { url: "https://api.testnet.solana.com", genesis: "4uhcVJyU9pJkvQyS88uRDiswHXSCkY3zQawwpjk2NsNY" },
} as const;
export type Cluster = keyof typeof clusters;

export const maxSignatures = 1000;
// The public RPC takes about two seconds per signature in a history search and
// works through a batch in order. Small parallel batches finish sooner.
const batchSize = 2;
const concurrency = 4;
const tries = 4;

/** An error whose message is safe to print. It never holds input or an RPC URL. */
export class CheckError extends Error {}

const alphabet = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
function decodeSignature(text: string): Buffer | null {
  if (!/^[1-9A-HJ-NP-Za-km-z]{64,88}$/.test(text)) return null;
  let value = 0n;
  for (const char of text) value = value * 58n + BigInt(alphabet.indexOf(char));
  const zeros = /^1*/.exec(text)![0].length;
  let hex = value === 0n ? "" : value.toString(16);
  if (hex.length % 2) hex = "0" + hex;
  const bytes = Buffer.concat([Buffer.alloc(zeros), Buffer.from(hex, "hex")]);
  return bytes.length === 64 ? bytes : null;
}

/** A base58 secret key has the same length as a signature. Its second half is its own public key. */
function isSecretKey(bytes: Buffer): boolean {
  const der = Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), bytes.subarray(0, 32)]);
  const jwk = createPublicKey(createPrivateKey({ key: der, format: "der", type: "pkcs8" })).export({ format: "jwk" });
  return Buffer.from(jwk.x!, "base64url").equals(bytes.subarray(32));
}

/** One signature per line. Blank lines and lines starting with # are skipped, duplicates removed. */
export function parseSignatures(text: string): string[] {
  const found = new Set<string>();
  for (const [index, raw] of text.replace(/^\uFEFF/, "").split(/\r?\n/).entries()) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const bytes = decodeSignature(line);
    if (!bytes) throw new CheckError(`Line ${index + 1} is not a transaction signature. Pass one per line. Nothing was sent.`);
    if (isSecretKey(bytes)) {
      throw new CheckError(`Line ${index + 1} is a secret key, not a signature. Nothing was sent. Treat the key as exposed if it came from a log.`);
    }
    found.add(line);
  }
  if (!found.size) throw new CheckError("No signatures found. Pass one per line on stdin.");
  if (found.size > maxSignatures) throw new CheckError(`Pass up to ${maxSignatures} signatures at a time. Nothing was sent.`);
  return [...found];
}

export interface CheckOptions {
  url: string;
  fetch?: typeof fetch;
  wait?: (ms: number) => Promise<unknown>;
}

async function call(method: string, params: unknown[], options: CheckOptions): Promise<unknown> {
  const wait = options.wait ?? (ms => new Promise(done => setTimeout(done, ms)));
  let reason = "";
  for (let attempt = 0; attempt < tries; attempt++) {
    let delay = 1000 * 2 ** attempt;
    try {
      const response = await (options.fetch ?? fetch)(options.url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        // A redirect could carry signatures to a host the user did not choose.
        redirect: "error",
        signal: AbortSignal.timeout(20_000),
      });
      if (response.ok) {
        const body = await response.json() as { result?: unknown; error?: { code?: unknown } } | null;
        if (body && body.error === undefined && body.result !== undefined) return body.result;
        const code = body?.error?.code;
        reason = Number.isInteger(code) ? `RPC error ${code}` : "an invalid RPC response";
      } else {
        await response.body?.cancel();
        reason = `HTTP ${response.status}`;
        if ([400, 401, 403, 404].includes(response.status)) break;
        const after = Number(response.headers.get("retry-after"));
        if (after > 0) delay = Math.min(after * 1000, 30_000);
      }
    } catch {
      // The original error can include the URL and its API key.
      reason = "no usable response";
    }
    if (attempt < tries - 1) await wait(delay);
  }
  throw new CheckError(reason);
}

/** Name the cluster behind the endpoint. A signature is only found on the cluster it was sent to. */
export async function identifyCluster(options: CheckOptions): Promise<Cluster | null> {
  const genesis = await call("getGenesisHash", [], options);
  const match = Object.entries(clusters).find(([, cluster]) => cluster.genesis === genesis);
  return match ? match[0] as Cluster : null;
}

function classify(signature: string, value: unknown): CheckResult {
  const result: CheckResult = { signature, outcome: "lookup_failed", slot: null, confirmationStatus: null, err: null };
  if (value === null) return { ...result, outcome: "not_found" };
  if (typeof value !== "object") return result;
  const status = value as Record<string, unknown>;
  // Without an explicit err field there is no execution result to report.
  if (!Number.isSafeInteger(status.slot) || status.err === undefined) return result;
  // Older nodes omit confirmationStatus. Null confirmations mean the block is rooted.
  const level = status.confirmationStatus ?? (status.confirmations === null ? "finalized" : "processed");
  if (level !== "processed" && level !== "confirmed" && level !== "finalized") return result;
  return {
    signature,
    outcome: level === "processed" ? "unsettled" : status.err === null ? "succeeded" : "execution_error",
    slot: status.slot as number,
    confirmationStatus: level,
    err: status.err,
  };
}

/** Look up every signature with history enabled. Results keep the input order. */
export async function checkSignatures(signatures: readonly string[], options: CheckOptions) {
  const results: CheckResult[] = new Array(signatures.length);
  const problems = new Set<string>();
  let next = 0;
  const work = async () => {
    while (next < signatures.length) {
      const start = next;
      next += batchSize;
      const batch = signatures.slice(start, start + batchSize);
      let values: unknown[] = [];
      try {
        const reply = await call("getSignatureStatuses", [batch, { searchTransactionHistory: true }], options);
        const list = (reply as { value?: unknown } | null)?.value;
        if (!Array.isArray(list) || list.length !== batch.length) throw new CheckError("an invalid RPC response");
        values = list;
      } catch (error) {
        problems.add(error instanceof CheckError ? error.message : "an unexpected error");
      }
      batch.forEach((signature, index) => { results[start + index] = classify(signature, values[index]); });
    }
  };
  await Promise.all(Array.from({ length: concurrency }, work));
  return { results, problems: [...problems] };
}

const sections: [CheckOutcome, string, string][] = [
  ["succeeded", "SUCCEEDED ON CHAIN", "If your system recorded these as failed, the record is wrong. Correct it before retrying or refunding."],
  ["execution_error", "FAILED ON CHAIN", "These were included in a block and returned an execution error."],
  ["unsettled", "NOT SETTLED YET", "A node processed these, but they are not confirmed. Check again shortly."],
  ["lookup_failed", "LOOKUP FAILED", "No answer from the RPC. This says nothing about the transactions. Run the check again."],
  ["not_found", "NOT FOUND", "This RPC has no record of these. That alone does not prove they failed. Before retrying,\ncheck that the blockhash expired and look again through an RPC with full history."],
];

export function summarize(results: readonly CheckResult[]) {
  const summary: Record<CheckOutcome, number> = { succeeded: 0, execution_error: 0, unsettled: 0, not_found: 0, lookup_failed: 0 };
  for (const { outcome } of results) summary[outcome]++;
  return summary;
}

export function formatCheck(results: readonly CheckResult[], cluster: Cluster | null): string {
  const summary = summarize(results);
  const total = results.length;
  const lines = [`Checked ${total} signature${total === 1 ? "" : "s"} on ${cluster ?? "an unrecognized cluster"}. ${summary.succeeded} succeeded.`];
  for (const [outcome, title, advice] of sections) {
    if (!summary[outcome]) continue;
    lines.push("", `${title} (${summary[outcome]})`, advice);
    for (const result of results) {
      if (result.outcome !== outcome) continue;
      lines.push("  " + result.signature);
      if (result.slot === null) continue;
      // The error comes from the RPC. Keep terminal control characters out of the report.
      const err = result.err === null ? "" : " · " + JSON.stringify(result.err).replace(/[^\x20-\x7e]/g, "?").slice(0, 160);
      lines.push(`    slot ${result.slot} · ${result.confirmationStatus}${err}`);
    }
  }
  return lines.join("\n");
}
