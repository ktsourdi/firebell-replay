# Observe an existing web3.js Connection

Use one [monitor](./monitor.md) per submission attempt, including each retry.
It observes results from your application's existing calls. Firebell never
constructs a Connection, polls a signature or sends a transaction in your app.

In a source checkout, run `node example-web3.ts` with Node.js 24.2+.
The [sample app](https://github.com/ktsourdi/firebell-replay/blob/main/example-web3.ts)
uses synthetic responses and needs no package installation. Its status label
depends on the evidence available so far.

| Notice | Sample label | What changed |
| --- | --- | --- |
| `deadline_reached` | Checking status | The app stopped waiting. Execution is unknown. |
| `window_closed` | Check history | A finalized height exceeded this blockhash's limit. |
| `history_miss` | Reconcile attempt | A subsequent history search returned no status. Execution is still unknown. |
| `confirmed` | Confirmed | A later lookup reported successful execution for this attempt. |

## Connect your application

The [Solana JavaScript client guide](https://solana.com/developers/docs/clients/official/javascript)
covers web3.js v3 and legacy v1. The monitor accepts both return shapes.
The excerpts assume you already have a `connection`, a signature and the
[locally installed SDK](../README.md#build-a-local-package).
In a Firebell source checkout, import from `./sdk.ts`.

```ts
import { createAttemptMonitor } from "@firebell/replay";

const attempt = createAttemptMonitor("swap-1", {
  onNotice(notice) {
    if (notice.kind === "diagnosis") {
      console.log(notice.trigger, notice.report.code, notice.report.nextCheck);
    } else {
      console.log(notice.kind);
    }
  },
});
```

Record only observations your app actually made. Keep the signature and its
mapping to this attempt private. Reuse the result of your original blockhash
request when you know that exact blockhash was used.

```ts
attempt.blockhash(latestUsed);  // getLatestBlockhash() or getLatestBlockhashAndContext()
attempt.rpcAccepted();         // after the send RPC returned a signature
attempt.deadlineReached();     // only when the app stopped waiting
```

A legacy Transaction can receive a different blockhash during submission.
For that path, check the transaction's actual `lastValidBlockHeight` after
the send returns and record that bound before `rpcAccepted()`. If the actual
limit is unknown, omit it. Never fetch a fresh blockhash to reconstruct the
old limit. This model covers recent blockhashes only.

For a simulation, call `attempt.simulation(result)` with the resolved
`simulateTransaction` response. Call `attempt.sendSkipped()` only if the
app explicitly skipped submission. A simulation failure alone leaves the
send decision open.

If your app already observes [block height](https://solana.com/developers/cookbook/transactions/confirmation),
keep the requested commitment with the observed height.

```ts
const commitment = "finalized";
const height = await connection.getBlockHeight(commitment);
attempt.blockHeight(height, commitment);
```

Only a finalized height strictly above the recorded limit establishes window
closure. Both number and bigint inputs must fit the nonnegative safe integer
range. The monitor ignores out-of-range values.

### Record a send that did not return a signature

Save the signature with the app's own record before the first send, since a
lost response will not include it. Sign first, send the serialized bytes with
`sendRawTransaction` and record what came back.

```ts
try {
  await connection.sendRawTransaction(wire);
  attempt.rpcAccepted();
} catch (error) {
  // Only a preflight answer carries a list of logs, which may be empty.
  if (error instanceof SendTransactionError && Array.isArray(error.logs)) attempt.sendRejected();
  else attempt.sendUncertain();
  throw error;
}
```

Checking the class alone is not enough. In web3.js 3.2.1 a timeout, an abort
and a connection reset during the send also arrive as `SendTransactionError`.
Firebell's integration tests cover both pinned versions. Do not use this rule
around `sendAndConfirmTransaction`, which throws the same class for a
transaction that executed with an error. Neither event proves failure.
Look up the saved signature before signing a replacement.

### Replace the await at a status lookup

```ts
const config = { searchTransactionHistory: true };
const pending = connection.getSignatureStatus(signature, config);
const result = await attempt.watchStatus(pending, config.searchTransactionHistory);
```

Keep your normal error handling. The resolved object and the original
rejection pass through unchanged. A rejected request emits a lookup failure.
Only a successful call returning a literal null status records a miss.

- For an existing `getSignatureStatuses([signature], config)` call, pass
  that promise instead. Use only one signature. Empty or multi-entry arrays
  supply no evidence. Firebell cannot verify the association with a signature.
- If you already awaited a successful response, pass it once to
  `attempt.signatureStatus(result, config.searchTransactionHistory)`.
  For a rejected lookup handled elsewhere use `attempt.statusLookupFailed(flag)`.
  Use `false` when the request omitted
  [history search](https://solana.com/developers/docs/rpc/http/getsignaturestatuses).
- A missing confirmation level or a processed status ends a lookup failure
  streak and leaves execution unresolved. The incident capture records
  `status_indeterminate` or `status_processed` respectively. Neither supplies
  replay evidence. After the window closes, a processed status adds
  [`processedSeen`](./monitor.md#connect-an-existing-solana-kit-client) to the notice. Only confirmed or finalized statuses with a valid error field
  establish success or execution error. A `confirmTransaction` receipt is a
  different shape and cannot be passed to `watchStatus`.
- A deadline, failed lookup or closed validity window never authorizes a retry.

## Run both real clients offline

The [isolated test package](https://github.com/ktsourdi/firebell-replay/tree/main/integration/web3)
pins [web3.js 3.2.1 and 1.99.0](https://github.com/solana-foundation/solana-web3.js/releases).
Both use an injected in-memory fetch implementation with synthetic JSON-RPC
replies. Simulation uses an empty unsigned message. The sample app supplies
the decision to skip a send, the RPC acceptance event and the deadline.
There is no signing, transaction submission or live RPC. The clients are
development dependencies of this test package only. The test package pins
`jayson` 5.1.0 via an npm override to keep the legacy client's older
`stream-json` and `uuid` dependency paths out of the installation. The v1
tests cover the RPC methods used here. Recheck the override when upgrading
the legacy client. It has no effect on applications installing Firebell.

Install once from a registry or warm cache, then run offline from the checkout.

```sh
npm ci --prefix integration/web3 --ignore-scripts --no-audit --no-fund
node integration/web3/export.mts | node cli.ts
node integration/web3/export.mts --legacy | node cli.ts
node integration/web3/export.mts --late-confirmation | node cli.ts
npm --prefix integration/web3 test
```

The first two pipelines reproduce the [same report](../examples/report.json)
as Solana Kit. With `--late-confirmation`, only `swap` changes to confirmed.
Use `--legacy` with either scenario to run it through 1.99.0.

### Keep the transport failure in a regression test

```sh
node integration/web3/export.mts --incident | node regression.ts web3-swap.test.mjs
node --test web3-swap.test.mjs
```

This separate [incident format](./regression.md) includes a rejected lookup
before the history miss and late confirmation. Send it to the regression
generator. The replay CLI deliberately rejects transport failure rows.
Review the generated expectations before committing a test. Keep signatures,
raw logs, RPC URLs and private data out of your inputs.
