# Firebell Replay

Did the Solana swap fail, or did the app stop waiting? Four synthetic
examples show how each new observation changes what a developer can conclude.

[Replay two swaps](https://firebell.dev/#demo) · [Investigate two incidents](https://firebell.dev/incidents/)

## Run locally

Use Node.js 24. Once you clone the repository, all four examples and the
tests run offline with no package installation.

```sh
git clone https://github.com/ktsourdi/firebell-replay.git
cd firebell-replay
node replay.ts
node --test index.test.ts evidence.test.ts
```

The examples work entirely from supplied observations. They make no
wallet or RPC calls and send no transactions or telemetry. Keep each
attempt in its own list, including retries.

## Read the timelines

The first swap confirms 1.89 seconds after the app stops waiting. The
timeout stays in the timeline even after the outcome changes.

| Elapsed | Observation | Outcome so far |
| ---: | --- | --- |
| 0.00 s | Swap started | `pending` |
| 1.24 s | Wallet signed | `pending` |
| 1.53 s | Transaction submitted | `submitted` |
| 6.53 s | App timed out | `unknown` |
| 8.42 s | Chain confirmed success | `confirmed` |

In the second swap, the user explicitly declines the signature request.
There is no signature to look up in an explorer.

| Elapsed | Observation | Outcome so far |
| ---: | --- | --- |
| 0.00 s | Swap started | `pending` |
| 0.32 s | Signature requested | `pending` |
| 2.04 s | User declined | `declined` |

### Inspect one attempt

Pass [`replay`](./index.ts) observations for a single attempt in chronological
order. Each observation has a `kind` and an elapsed time in milliseconds
(`atMs`). The result contains the ordered `events` and the current `outcome`.

```ts
import { replay, scenarios } from "./index.ts";

const swap = scenarios.timeout;
const atDeadline = replay(swap.slice(0, 4));
const afterConfirmation = replay(swap);

console.log(atDeadline.outcome);         // unknown
console.log(afterConfirmation.outcome);  // confirmed
console.log(afterConfirmation.events.slice(-2));
// [{ atMs: 6530, kind: "timeout" }, { atMs: 8420, kind: "confirmed" }]
```

## Investigate the incidents

[`diagnose`](./evidence.ts) takes an ordered list of app decisions and
RPC observations for one attempt. It returns a `code`, a `title` and a
`detail` explaining the finding. These inputs use the simplified event
shapes in [`fixtures`](./evidence.ts).

**Simulation error.** `simulateTransaction` reports `Custom 6001` at
instruction index 2. That leaves the app's next action unknown. An
explicit `sendSkipped` event establishes that the app skipped submission.

**Validity window closed.** The RPC returns a signature. The finalized
block height reaches 312451, past the last valid height of 312450 for
this recent blockhash. A subsequent status lookup with transaction history
enabled returns `null`. Whether the transaction executed remains unknown.
A later confirmation can still resolve the outcome.

```ts
import { diagnose, fixtures } from "./evidence.ts";

const { simulation, expiry } = fixtures;
console.log(diagnose(simulation.slice(0, 1)).code); // unknown
console.log(diagnose(simulation).code);             // send_skipped
console.log(diagnose(expiry).code);                 // window_closed
console.log(diagnose(expiry).detail);
// Finalized block height 312451 exceeded 312450. No confirmation observed in the subsequent history lookup.
```

## Feedback

If you find a case the replay misses, [open an issue](https://github.com/ktsourdi/firebell-replay/issues/new) with a short list of synthetic events, the outcome you expected and the outcome you saw. Keep wallet addresses, signatures, private logs and credentials out of examples.

## License

[MIT](./LICENSE)
