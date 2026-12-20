# Record one Solana Kit attempt

Run `node example-kit.ts` from the repository root with Node.js 24.2 or
later. The [example](../example-kit.ts) uses synthetic responses and prints
`send_skipped` for one attempt and `window_closed` for the other. It runs
offline without installing Kit. The response shapes were checked against
[Solana Kit](https://github.com/anza-xyz/kit) 8.7.0 with a mock RPC
transport. The recorder accepts both `number` and `bigint` for instruction
indices and custom error codes.

## Add observations at existing call sites

Create one recorder for each attempt, including retries. Use a short local
ID such as `swap-1` and keep the mapping to the signature inside your app.
The recorder measures elapsed milliseconds from creation. These excerpts
assume your app already has a Kit `rpc` client.

```ts
import { createKitAttempt, diagnoseAppLogs } from "./sdk.ts";

const attempt = createKitAttempt("swap-1");
const latest = await rpc.getLatestBlockhash().send();
attempt.blockhash(latest);
```

Use the [recent blockhash](https://solana.com/docs/rpc/http/getlatestblockhash)
that actually goes into this transaction. A later refresh would give the
wrong validity bound. Durable nonces are outside this example.

If you [simulate](https://solana.com/docs/rpc/http/simulatetransaction)
the encoded transaction, record the result and the app's decision separately.
Here the app already skips submission on any simulation error.

```ts
const simulation = await rpc.simulateTransaction(wire, { encoding: "base64" }).send();
attempt.simulation(simulation);
if (simulation.value.err !== null) {
  attempt.sendSkipped();
  return diagnoseAppLogs(attempt.snapshot()).get("swap-1");
}
```

Call `attempt.rpcAccepted()` only after your existing
[`sendTransaction`](https://solana.com/docs/rpc/http/sendtransaction)
call returns a signature. A locally derived signature cannot establish
RPC acceptance. If the app stops waiting, call `attempt.deadlineReached()`.
Keep the recorder for subsequent observations of the same signature.

```ts
const commitment = "finalized";
const height = await rpc.getBlockHeight({ commitment }).send();
attempt.blockHeight(height, commitment);

const searchTransactionHistory = true;
const statuses = await rpc.getSignatureStatuses([signature], { searchTransactionHistory }).send();
attempt.signatureStatus(statuses, searchTransactionHistory);
const diagnosis = diagnoseAppLogs(attempt.snapshot()).get("swap-1");
```

## Interpret the result

- The recorder extracts the instruction index and custom code only for
  `InstructionError` with `Custom`. Other errors retain only their category.
  The most recent simulation before a skip supplies its error details.
- A [finalized block height](https://solana.com/docs/rpc/http/getblockheight)
  above the recorded limit closes the validity window. Heights outside the
  nonnegative safe integer range are ignored to prevent rounding.
- Use a [single-signature lookup](https://solana.com/docs/rpc/http/getsignaturestatuses).
  Empty or batched results, `processed` and indeterminate commitment add no
  evidence. A literal `null` entry records a miss. A failed request adds
  no observation. A later confirmed or finalized status resolves execution.
- A closed window with a missing status leaves execution uncertain. Reconcile
  the original attempt before deciding whether another send is appropriate.
