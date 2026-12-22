import assert from "node:assert/strict";
import * as v3 from "@solana/web3.js";
import * as v1 from "web3-v1";

export const response = (value: unknown) => ({ context: { slot: 123 }, value });
export const placeholder = "1".repeat(64);
export const blockhash = "1".repeat(32) as v3.BlockhashWithExpiryBlockHeight["blockhash"];

/** A JSON-RPC error response, as opposed to a request that got no response. */
export class RpcError {
  readonly body: { code: number; message: string; data?: unknown };
  constructor(body: RpcError["body"]) { this.body = body; }
}

// Each real Connection serializes the request and decodes the wire response.
// The injected fetch handles all HTTP requests locally, including failures.
export function mockConnection(version: "v1" | "v3", ...replies: [method: string, result: unknown][]) {
  const calls: { method: string; params: unknown[] }[] = [];
  const fetch: typeof globalThis.fetch = async (_url, init) => {
    assert.ok(typeof init?.body === "string");
    const { id, method, params } = JSON.parse(init.body);
    const reply = replies[calls.length];
    calls.push({ method, params });
    assert.ok(reply, "Unexpected RPC request");
    assert.equal(method, reply[0]);
    if (reply[1] instanceof Error) throw reply[1];
    if (reply[1] instanceof RpcError) return Response.json({ id, jsonrpc: "2.0", error: reply[1].body });
    return Response.json({ id, jsonrpc: "2.0", result: reply[1] });
  };
  const client = version === "v1" ? v1 : v3;
  const connection = new client.Connection("https://firebell.invalid", { fetch, disableRetryOnRateLimit: true });

  // An empty, unsigned message avoids any wallet or blockhash request.
  function simulate() {
    const args = { recentBlockhash: blockhash, instructions: [] };
    if (connection instanceof v1.Connection) {
      const msg = new v1.TransactionMessage({ ...args, payerKey: v1.PublicKey.default });
      return connection.simulateTransaction(new v1.VersionedTransaction(msg.compileToV0Message()));
    }
    const msg = new v3.TransactionMessage({ ...args, payerKey: v3.PublicKey.default });
    return connection.simulateTransaction(new v3.VersionedTransaction(msg.compileToV0Message()));
  }

  function done() {
    assert.deepEqual(calls.map(call => call.method), replies.map(([method]) => method));
  }
  return { connection, simulate, calls, done, SendTransactionError: client.SendTransactionError };
}
