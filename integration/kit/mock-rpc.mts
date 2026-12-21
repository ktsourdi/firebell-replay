import assert from "node:assert/strict";
import { createSolanaRpcFromTransport, isJsonRpcPayload, signature } from "@solana/kit";

// Only Kit's request builder and response transformer run. The transport returns
// synthetic JSON-RPC results in order and fails on unexpected calls.
export function mockRpc(...replies: [method: string, result: unknown][]) {
  return createSolanaRpcFromTransport(async <T,>({ payload }: { payload: unknown }) => {
    assert.ok(isJsonRpcPayload(payload) && "id" in payload);
    const reply = replies.shift();
    assert.ok(reply, `Unexpected request for ${payload.method}`);
    assert.equal(payload.method, reply[0]);
    if (payload.method === "getSignatureStatuses") {
      assert.deepEqual(payload.params, [[placeholder], { searchTransactionHistory: true }]);
    }
    return { id: payload.id, jsonrpc: "2.0", result: reply[1] } as T;
  });
}

export const response = (value: unknown) => ({ context: { slot: 123 }, value });
export const placeholder = signature("1".repeat(64));
export const history = { searchTransactionHistory: true };
