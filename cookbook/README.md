# Firebell incident cookbook

Nine synthetic Solana incidents show what an app can safely tell a user as
evidence arrives. Start in the repository root with Node.js 24.2 or newer.
The CLI runs offline without installing packages, connecting a wallet or
contacting an RPC endpoint.

```sh
node cookbook.ts
node cookbook.ts retry --at 3
node cookbook.ts retry
node --test cookbook.test.ts
```

`--at 3` includes rows 0 through 3. Omit it to see the full case. Evidence
numbers refer to **zero-based rows in the original fixture**. Each attempt
has its own elapsed clock. Follow arrival order across attempts.

For an interactive version, run `node scripts/build-cookbook.mjs` and open
`dist/firebell-cookbook.html` in a browser. Step through the cases offline.
At each pause, decide what the app should display before revealing the next row.

## 1. Transaction timed out, then confirmed

Run `node cookbook.ts timeout --at 1` with the [timeout fixture](fixtures/timeout.json).
The [send RPC](https://solana.com/developers/docs/rpc/http/sendtransaction)
returned a signature, but the app stopped waiting at 5,000 ms. Keep the
receipt pending and check that signature for a confirmed or finalized status.

Run `node cookbook.ts timeout`. Row 2 confirms success 1,890 ms after the
deadline. Update the original receipt. Without row 2 the outcome stays `unknown`.

## 2. Retry confirmed while the original was still pending

Compare `node cookbook.ts retry --at 3` with `node cookbook.ts retry`.
In the [retry fixture](fixtures/retry.json), B confirms first. Only row 4
resolves A. Match both signatures to the order and reconcile the actual
effects before fulfilling it again. Two confirmations alone cannot establish
a duplicate charge.

Try this check from the repository root. Remove `attempt.attemptId === id &&`
to simulate a receipt that credits A when B confirms. The first assertion fails.

```sh
node --input-type=module <<'JS'
import assert from "node:assert/strict";
import { replayIncident } from "./sdk.ts";
import rows from "./cookbook/fixtures/retry.json" with { type: "json" };

function confirmed(id, observations) {
  return replayIncident(observations).outcomes.some(
    attempt => attempt.attemptId === id && attempt.code === "confirmed"
  );
}
assert.equal(confirmed("A", rows.slice(0, 4)), false);
assert.equal(confirmed("B", rows.slice(0, 4)), true);
assert.equal(confirmed("A", rows), true);
JS
```

## 3. Simulation returned Custom 6001

Run `node cookbook.ts simulation --at 0`. The [simulation fixture](fixtures/simulation.json)
records a [simulation error](https://solana.com/developers/docs/rpc/http/simulatetransaction)
at instruction index 2. Identify the program for that instruction and look
up its definition of 6001. Check what the app did after simulation.

Run `node cookbook.ts simulation`. Only the explicit `send_skipped` at row 1
justifies displaying “Not sent”. Without the send decision, keep it unknown.

## 4. Blockhash reached its last valid height

Run `node cookbook.ts expiry --at 2`. In the [expiry fixture](fixtures/expiry.json)
the finalized height equals the recorded limit of 312450. This leaves
[expiry](https://solana.com/developers/cookbook/transactions/confirmation)
unproven. Check the bound belongs to the blockhash used for this submission.

Run `node cookbook.ts expiry --at 3`. Height 312451 closes the window.
Check the original signature with transaction history enabled. Run
`node cookbook.ts expiry` to see the subsequent `null` result. Reconcile
the order with the app's records. Execution remains unresolved. A lookup
with `historySearched: false` would leave that history check outstanding.

## 5. RPC lookup failed, returned null, then reported conflicting results

Use the [RPC fixture](fixtures/rpc.json) to distinguish three decisions.

| Command | Evidence and next check |
| --- | --- |
| `node cookbook.ts rpc --at 1` | The request failed. Obtain a successful lookup for this signature. |
| `node cookbook.ts rpc --at 2` | The [status lookup](https://solana.com/developers/docs/rpc/http/getsignaturestatuses) answered with `null`. Keep the attempt open. |
| `node cookbook.ts rpc` | Rows 3 and 4 report success and execution error for the same ID. Hold the receipt and verify the signature mapping for both rows. |

The `conflict` notice explains why the final code returns to `unknown`.
If the records belong to separate attempts, assign distinct IDs and replay
them. A newer contradictory row cannot settle which observation to trust.

## 6. Wallet request went unanswered or the user declined

Run `node cookbook.ts wallet --at 1`. The [wallet fixture](fixtures/wallet.json)
shows a pending request. Silence cannot establish a rejection. Run
`node cookbook.ts wallet` to see the explicit decline. End the attempt
and let the user decide whether to start again. There is no signature to query.

## 7. The send response was lost, then the transaction confirmed

Run `node cookbook.ts lost --at 1`. In the [fixture](fixtures/lost.json) the
send request timed out with no answer. The transaction may have been sent, so
“Failed” would be a guess. Keep the receipt pending and look up the signature
the app saved before sending.

Run `node cookbook.ts lost`. Row 2 confirms success. An app that had already
signed a replacement could now have two effects to reconcile.

## 8. The send response was lost, then the blockhash expired

Run `node cookbook.ts lost-expired --at 2`. The [fixture](fixtures/lost-expired.json)
starts with the same two rows. A finalized height above the limit closes the
window. It says nothing about whether the transaction executed earlier.

Run `node cookbook.ts lost-expired`. A history search after closure returned
`null`. Execution stays unresolved in the report. Reconcile the order before
starting again. Without a saved signature this lookup is impossible. Check the
wallet's activity instead.

## 9. The send response was lost, and the retry paid again

Run `node cookbook.ts lost-retry --at 1`. In the [fixture](fixtures/lost-retry.json)
the connection dropped before the send returned an answer. The app knows only
that its request failed. Showing “Failed, try again” here invites a second payment.
Look up the signature saved before sending.

Run `node cookbook.ts lost-retry`. The app signed B with a new blockhash, so B
is a different transaction and the network accepts both. A was found only
when the app finally checked its signature. Reconcile both effects with the order.

The data is synthetic. The pattern comes from public reports in
[wallets](https://github.com/gemwalletcom/wallet/issues/1898) and
[client libraries](https://github.com/anza-xyz/kit/issues/2267).
Before the app signs again, keep these two rules:

- Sending the **same signed bytes** again is safe. They carry the same signature,
  so they can execute at most once.
- Sign a new transaction only after the first one's blockhash has expired and
  a later history lookup found nothing. If any RPC ever reported the first
  signature, check through another RPC as well.

## Keep a regression test

Every fixture except the wallet timeline works with the [regression generator](../docs/regression.md).
Choose a fresh filename and run the test only after generation succeeds.

```sh
node regression.ts retry.test.mjs < cookbook/fixtures/retry.json &&
  node --test retry.test.mjs
```

Review the expected intermediate notices and final outcomes before committing.
Add an assertion for your own receipt or fulfillment logic. Never treat a
timeout, missing status or closed window as permission to resend.

For a [v2 JSON report](../docs/json-v2.md), use any fixture except the RPC and wallet cases.

```sh
node cli.ts < cookbook/fixtures/expiry.json
```

The RPC case includes a transport failure that requires the
[incident format](../docs/regression.md#format-and-limits).
The wallet case uses the separate [wallet timeline](../index.ts) and its
[tests](../index.test.ts). Neither the replay CLI nor the generator accepts that format.
