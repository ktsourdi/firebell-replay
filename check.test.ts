import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { checkSignatures, clusters, formatCheck, parseSignatures, summarize } from "./signature-check.ts";

const alphabet = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
function encode(bytes: Uint8Array) {
  let value = BigInt("0x" + Buffer.from(bytes).toString("hex")), text = "";
  for (; value; value /= 58n) text = alphabet[Number(value % 58n)] + text;
  return "1".repeat(bytes.findIndex(byte => byte !== 0)) + text;
}
// Synthetic bytes in the shape of a signature. None of these belong to a transaction.
const sig = (n: number) => encode(new Uint8Array(64).fill(n));
const ok = { slot: 9, confirmations: null, err: null, confirmationStatus: "finalized" };
const err = { InstructionError: [2, { Custom: 6001 }] };
const wait = async () => {};
const reply = (result: unknown, init?: ResponseInit) => new Response(JSON.stringify({ jsonrpc: "2.0", id: 1, result }), init);

test("reads one signature per line and removes duplicates", () => {
  assert.deepEqual(parseSignatures(`\uFEFF# failed\r\n${sig(1)}\r\n\n ${sig(2)} \n${sig(1)}\n`), [sig(1), sig(2)]);
  const leadingZero = new Uint8Array(64).fill(7);
  leadingZero[0] = 0;
  assert.equal(parseSignatures(encode(leadingZero)).length, 1);
});

test("rejects anything else without repeating it", () => {
  for (const bad of ["private-note", `failed ${sig(1)}`, sig(1).slice(0, -3), "z".repeat(88), encode(new Uint8Array(32).fill(4))]) {
    assert.throws(() => parseSignatures(`${sig(1)}\n${bad}`), (error: Error) =>
      error.message.startsWith("Line 2 is not") && !error.message.includes(bad));
  }
  assert.throws(() => parseSignatures("\n# none\n"), /No signatures/);
});

test("refuses a secret key, which has the length of a signature", () => {
  const jwk = generateKeyPairSync("ed25519").privateKey.export({ format: "jwk" });
  const key = encode(Buffer.concat([Buffer.from(jwk.d!, "base64url"), Buffer.from(jwk.x!, "base64url")]));
  assert.throws(() => parseSignatures(key), (error: Error) => /secret key/.test(error.message) && !error.message.includes(key));
});

test("keeps each outcome separate and in input order", async () => {
  const values = [
    ok, { ...ok, err }, { ...ok, confirmations: 0, confirmationStatus: "processed" }, null,
    { ...ok, confirmationStatus: undefined }, { ...ok, confirmations: 3, confirmationStatus: "confirmed" },
    { slot: 9, confirmations: null }, { ...ok, confirmationStatus: "new" },
    { ...ok, err, confirmations: 0, confirmationStatus: "processed" },
  ];
  const signatures = values.map((_, i) => sig(i + 1));
  const { results } = await checkSignatures(signatures, {
    url: "http://rpc.test", wait,
    fetch: async (_url, init) => {
      const [batch, config] = JSON.parse(init!.body as string).params;
      assert.deepEqual(config, { searchTransactionHistory: true });
      return reply({ context: { slot: 10 }, value: batch.map((s: string) => values[signatures.indexOf(s)]) });
    },
  });
  assert.deepEqual(results.map(r => r.signature), signatures);
  assert.deepEqual(results.map(r => r.outcome), ["succeeded", "execution_error", "unsettled", "not_found",
    "succeeded", "succeeded", "lookup_failed", "lookup_failed", "unsettled"]);
  assert.deepEqual(results[1].err, err);
});

test("a failed lookup is never reported as not found", async () => {
  const cases: [() => Promise<Response>, number, RegExp][] = [
    [async () => { throw new Error("https://rpc.test/?key=secret"); }, 4, /^no usable response$/],
    [async () => new Response("busy", { status: 429 }), 4, /^HTTP 429$/],
    [async () => new Response("no", { status: 403 }), 1, /^HTTP 403$/],
    [async () => new Response(JSON.stringify({ error: { code: -32005, message: "secret" } })), 4, /^RPC error -32005$/],
    [async () => new Response("<html>"), 4, /^no usable response$/],
    [async () => reply({ value: [] }), 1, /^an invalid RPC response$/],
  ];
  for (const [answer, calls, problem] of cases) {
    let count = 0;
    const { results, problems } = await checkSignatures([sig(1)], {
      url: "http://rpc.test", wait, fetch: () => { count++; return answer(); },
    });
    assert.equal(results[0].outcome, "lookup_failed");
    assert.equal(count, calls);
    assert.equal(problems.length, 1);
    assert.match(problems[0], problem);
  }
});

test("retries after a rate limit and honors Retry-After", async () => {
  const waits: number[] = [];
  let count = 0;
  const { results } = await checkSignatures([sig(1)], {
    url: "http://rpc.test", wait: async ms => { waits.push(ms); },
    fetch: async () => count++ ? reply({ value: [ok] }) : new Response("", { status: 429, headers: { "retry-after": "7" } }),
  });
  assert.equal(results[0].outcome, "succeeded");
  assert.deepEqual(waits, [7000]);
});

test("one failed batch leaves the others intact", async () => {
  const signatures = Array.from({ length: 30 }, (_, i) => sig(i + 1));
  const { results } = await checkSignatures(signatures, {
    url: "http://rpc.test", wait,
    fetch: async (_url, init) => {
      const [batch] = JSON.parse(init!.body as string).params;
      return batch.includes(sig(1)) ? new Response("", { status: 500 }) : reply({ value: batch.map(() => ok) });
    },
  });
  const summary = summarize(results);
  assert.equal(results[0].outcome, "lookup_failed");
  assert.equal(results[29].outcome, "succeeded");
  assert.equal(summary.lookup_failed + summary.succeeded, 30);
});

test("the text report explains a miss and strips control characters from RPC errors", () => {
  const base = { slot: null, confirmationStatus: null, err: null };
  const text = formatCheck([
    { ...base, signature: sig(1), outcome: "not_found" },
    { signature: sig(2), outcome: "execution_error", slot: 5, confirmationStatus: "finalized", err: { x: "\u001b[31m\u202e" } },
  ], "mainnet");
  assert.match(text, /does not prove they failed/);
  assert.match(text, /0 succeeded/);
  assert.doesNotMatch(text, /SUCCEEDED|[^\x20-\x7e\n·]/);
});

function cli(args: string[], input: string, url?: string) {
  const { FIREBELL_RPC_URL: _, ...env } = process.env;
  const child = spawn(process.execPath, ["check.ts", ...args], {
    cwd: import.meta.dirname, env: url === undefined ? env : { ...env, FIREBELL_RPC_URL: url },
  });
  let stdout = "", stderr = "";
  child.stdout.on("data", chunk => { stdout += chunk; });
  child.stderr.on("data", chunk => { stderr += chunk; });
  child.stdin.end(input);
  return new Promise<{ code: number | null; stdout: string; stderr: string }>(done =>
    child.on("close", code => done({ code, stdout, stderr })));
}

test("the command checks the cluster, reports JSON and keeps the RPC URL private", async t => {
  const methods: string[] = [];
  let deny = false;
  const server = createServer(async (request, response) => {
    let body = "";
    for await (const chunk of request) body += chunk;
    const { method, params } = JSON.parse(body);
    methods.push(method);
    if (method !== "getGenesisHash" && deny) return void response.writeHead(403).end();
    const result = method === "getGenesisHash" ? clusters.devnet.genesis : { value: params[0].map(() => ok) };
    response.end(JSON.stringify({ result }));
  });
  await new Promise<void>(done => server.listen(0, "127.0.0.1", done));
  t.after(() => server.close());
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/?api-key=private-key`;

  const good = await cli(["--json"], sig(1), url);
  assert.equal(good.code, 0, good.stderr);
  const report = JSON.parse(good.stdout);
  assert.deepEqual([report.version, report.cluster, report.summary.succeeded], [1, "devnet", 1]);

  methods.length = 0;
  const wrong = await cli(["--cluster", "mainnet"], sig(1), url);
  assert.equal(wrong.code, 2);
  assert.match(wrong.stderr, /is on devnet, not mainnet/);
  assert.deepEqual(methods, ["getGenesisHash"]);

  deny = true;
  const failed = await cli([], sig(1), url);
  assert.equal(failed.code, 1);
  assert.match(failed.stdout, /LOOKUP FAILED/);
  assert.match(failed.stderr, /HTTP 403/);
  for (const run of [good, wrong, failed]) assert.doesNotMatch(run.stdout + run.stderr, /private-key|127\.0\.0\.1/);

  methods.length = 0;
  assert.equal((await cli([], "private-note", url)).code, 2);
  assert.deepEqual(methods, []);
});

test("the command needs an explicit network choice", async () => {
  const [none, unknown, badUrl, help] = await Promise.all([
    cli([], sig(1)), cli(["--cluster", "toString"], sig(1)), cli([], sig(1), "file:///private-path"), cli(["--help"], ""),
  ]);
  assert.deepEqual([none.code, unknown.code, badUrl.code, help.code], [2, 2, 2, 0]);
  assert.doesNotMatch(badUrl.stderr, /private-path/);
  assert.match(help.stdout, /never sends a transaction/);
});
