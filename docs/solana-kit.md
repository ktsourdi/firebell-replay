# Record one Solana Kit attempt

Run `node example-kit.ts` from the repository root with Node.js 24.2 or
later. The [example](../example-kit.ts) uses synthetic responses and prints
`send_skipped` for one attempt and `window_closed` for the other. It runs
offline without installing Kit. The response shapes were checked against
[Solana Kit](https://github.com/anza-xyz/kit) 8.7.0 with a mock RPC
transport. The recorder accepts both `number` and `bigint` for instruction
indices and custom error codes.

## Reproduce the two incidents

The [exporter](../integration/kit/export.mts) connects the Kit client to an
[in-memory transport](../integration/kit/mock-rpc.mts). The transport returns
synthetic JSON-RPC replies for simulation, blockhash, height and status calls.
The example app supplies the decision to skip a send, the RPC acceptance event
and its own deadline. There is no endpoint, signing step or transaction submission.

From a clean checkout, install the isolated Kit dependency with the first
command. The remaining commands run offline with Node.js 24.2+.

```sh
npm ci --prefix integration/kit --ignore-scripts --no-audit --no-fund
node integration/kit/export.mts
node integration/kit/export.mts | node cli.ts
node integration/kit/export.mts --late-confirmation | node cli.ts
```

The exporter writes only normalized JSON to stdout. The default run reproduces
the seven observations in [attempts.json](../examples/attempts.json). The CLI
produces the [v2 example report](../examples/report.json). The synthetic clock
advances immediately, with no real wait.

| Attempt | First report | With one more status observation |
| --- | --- | --- |
| `quote` | `send_skipped` from rows 0 and 1 | Unchanged |
| `swap` | `window_closed` from rows 2, 3, 5 and 6. Execution is unknown. | `confirmed` from row 7 |

The optional flag appends a confirmed success observed at 65,000 ms. It keeps
all seven earlier events. This timestamp indicates when the status became
visible to the app. The actual execution time is unknown. The example never
retries the swap.

## Run the integration tests

The [integration suite](../integration/kit/replay.test.mts) uses the actual
Kit RPC client from the isolated [test package](../integration/kit/package.json).
An in-memory transport returns synthetic JSON-RPC responses. It has no RPC
endpoint or wallet. App acceptance and deadline events are supplied explicitly.

Run these commands from the repository root with Node.js 24 and npm.
Dependency installation needs access to the npm registry or a warm cache.
The tests run offline after installation.

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm ci --prefix integration/kit --ignore-scripts --no-audit --no-fund
node node_modules/typescript/bin/tsc --project integration/kit/tsconfig.json
npm --prefix integration/kit test
```

The suite checks that the recorder handles Kit's bigint error fields,
preserves uncertainty after a deadline and a history miss, and distinguishes
late success from confirmed execution errors. Kit stays out of the SDK and
portable skill packages.

## Add observations at existing call sites

Create one recorder for each attempt, including retries. Use a short local
ID such as `swap-1` or a UUID and keep the mapping to the signature inside your app.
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

### Record a send that did not return a signature

Save the signature with the app's own record before the first send. It comes
from the signed transaction, through `getSignatureFromTransaction`. Then
record what the send actually returned.

```ts
import { isSolanaError, SOLANA_ERROR__JSON_RPC__SERVER_ERROR_SEND_TRANSACTION_PREFLIGHT_FAILURE } from "@solana/kit";

try {
  await rpc.sendTransaction(wire, { encoding: "base64" }).send();
  attempt.rpcAccepted();
} catch (error) {
  if (isSolanaError(error, SOLANA_ERROR__JSON_RPC__SERVER_ERROR_SEND_TRANSACTION_PREFLIGHT_FAILURE)) {
    attempt.sendRejected();
  } else {
    attempt.sendUncertain(); // timeout, abort, transport or gateway error
  }
  throw error;
}
```

Neither event proves that the transaction failed. A preflight error also
appears when the transaction was already processed. Look up the saved
signature before deciding what to show or whether to sign a replacement.

### Look up the outcome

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
  strictly above the recorded limit [establishes expiry](https://solana.com/developers/cookbook/transactions/confirmation).
  At the limit itself the window's closure remains unproven. Heights outside the
  nonnegative safe integer range are ignored to prevent rounding.
- Use a [single-signature lookup](https://solana.com/docs/rpc/http/getsignaturestatuses).
  Empty or batched results, `processed` and indeterminate commitment add no
  evidence. A literal `null` entry records a miss. A failed request adds
  no observation. A later confirmed or finalized status resolves execution.
- A closed window with a missing status leaves execution uncertain. Reconcile
  the original attempt before deciding whether another send is appropriate.
