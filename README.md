# Firebell Replay

Did the Solana swap fail, or did the app stop waiting? Replay two simulated
swaps in TypeScript to see what the app could know at each step.

[Try the interactive demo](https://firebell.vercel.app/#demo)

## Run locally

Use Node.js 24. Once you clone the repository, the replay and tests run
offline with no package installation.

```sh
git clone https://github.com/ktsourdi/firebell-replay.git
cd firebell-replay
node replay.ts
node --test index.test.ts
```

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

## Inspect one attempt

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

This example works entirely from supplied observations. It uses synthetic
data, makes no wallet or RPC calls, and sends no transactions or telemetry.
Use a separate list for each retry.

## Feedback

If you find a case the replay misses, [open an issue](https://github.com/ktsourdi/firebell-replay/issues/new) with a short list of synthetic events, the outcome you expected and the outcome you saw. Keep wallet addresses, signatures, private logs and credentials out of examples.

## License

[MIT](./LICENSE)
