# Firebell Replay

[![Tests](https://github.com/ktsourdi/firebell-replay/actions/workflows/test.yml/badge.svg?branch=main)](https://github.com/ktsourdi/firebell-replay/actions/workflows/test.yml)

Did the Solana swap fail, or did your app stop waiting? Firebell Replay is
a TypeScript SDK for diagnosing one transaction attempt at a time. Replay a
saved incident offline, [get automatic notices](./docs/monitor.md) as your
backend observes a deadline or [turn a capture into a regression test](./docs/regression.md).

**Alpha** · MIT · Zero runtime dependencies · [Solana Kit](./docs/solana-kit.md) · [web3.js](./docs/web3.md) · [Agent skill](#use-the-agent-skill) · [Roadmap](./ROADMAP.md)

[Incident Cookbook](./cookbook/README.md) · [Replay two swaps](https://firebell.dev/#demo) · [Investigate two incidents](https://firebell.dev/incidents/)

Firebell Replay runs offline, except for [`check.ts`](./docs/check.md), which asks
an RPC you choose about the signatures you give it. Firebell never requires wallet verification,
a signature or a recovery phrase. [Report suspicious requests](./SECURITY.md).

## Check transactions you recorded as failed

Some of them may have succeeded. Put their signatures in a file, one per line,
and compare them with the chain. This works with a backend in any language.

```sh
npx -p @ktsourdi/firebell-replay firebell-check --cluster mainnet < failed.txt
```

This needs Node.js 24.2 or newer. In a checkout, run
`node check.ts --cluster mainnet < failed.txt` with nothing to install.

The command separates confirmed successes, execution errors and signatures the
RPC could not find. A missing record is never reported as a failure. It uses the
network and never sends a transaction. [Read the guide](./docs/check.md) before using
it with your own RPC.

## Run locally

Use Node.js 24.2 or newer. The examples and core tests below run offline
with no package installation.

```sh
git clone https://github.com/ktsourdi/firebell-replay.git
cd firebell-replay
node cookbook.ts
node cli.ts < examples/attempts.json
node example-monitor.ts
node example-kit.ts
node example-web3.ts
node replay.ts
node --test *.test.ts trials/*.test.ts
```

The examples work entirely from supplied observations. They make no
wallet or RPC calls and send no transactions or telemetry. Assign a fresh
local attempt ID to each retry.

### Incident Cookbook

What would you show a user if a retry confirmed first? Compare these two
views of the same synthetic action.

```sh
node cookbook.ts retry --at 3
node cookbook.ts retry
```

At row 3, only B has confirmed. Row 4 adds a late confirmation for A.
Check both effects against the order before fulfilling it again.

The [nine recipes](./cookbook/README.md) cover timeouts, retries, simulation
errors, blockhash expiry, conflicting RPC results, wallet rejection and
lost send responses.
Each has a fixture, an executable test and a next check. Run
`node scripts/build-cookbook.mjs` and open `dist/firebell-cookbook.html`
to explore the same cases offline and save the examples.

### Turn an incident into a regression test

Both attempts eventually confirmed. Did the backend distinguish the earlier
RPC failure from a successful history lookup with no result?

```sh
node example-monitor.ts --incident | node regression.ts retry.test.mjs
node --test retry.test.mjs
```

The generated file checks six notices, their evidence and both final outcomes
against the current SDK. A lost intermediate notice fails the test even when
both final outcomes stay the same. Review the saved expectations before you
commit them. The generator replaces attempt IDs and refuses to overwrite a file.
[Capture your own case or test an application policy](./docs/regression.md).

### Get a diagnosis as the backend runs

Give each submission attempt its own monitor. Connect its methods to the
observations your app already makes. A callback receives meaningful changes.

```ts
import { createAttemptMonitor } from "./sdk.ts";

const attempt = createAttemptMonitor("swap-1", {
  onNotice(notice) {
    if (notice.kind === "diagnosis") {
      console.log(notice.trigger, notice.report.code, notice.report.nextCheck);
    } else {
      console.log(notice.kind);
    }
  },
});
attempt.rpcAccepted();        // quiet
attempt.deadlineReached();    // deadline_reached, unknown
attempt.deadlineReached();    // repeated observation, quiet
attempt.statusLookupFailed(true); // status_lookup_failed, no RPC response
attempt.signatureStatus({ value: [{ confirmationStatus: "confirmed", err: null }] }, true);
// confirmed, confirmed, null
```

In the [two-attempt example](./example-monitor.ts), B confirms while A's
execution remains unresolved. Run `node example-monitor.ts` to see the four
notices in order. The [monitor guide](./docs/monitor.md) covers existing Kit
promises, structured app events, bounded storage and OpenTelemetry span events.

If the send itself times out, call `attempt.sendUncertain()`. If the RPC
answers with an explicit error, call `attempt.sendRejected()`. Both leave
execution unknown. Save the signature before sending so that the app can
[look it up later](./docs/json-v2.md#record-the-result-of-a-send).

### Use an existing web3.js Connection

Pass the promise from your app's existing single-signature lookup to the
monitor above. Keep the signature and its mapping to the attempt in your app.

```ts
const history = { searchTransactionHistory: true };
const pending = connection.getSignatureStatus(signature, history);
const result = await attempt.watchStatus(pending, history.searchTransactionHistory);
```

The monitor returns the original result or rethrows the original error.
Run `node example-web3.ts` to see the sample app's status label change after
a deadline, a closed window, a history miss and a late confirmation.
The [web3.js guide](./docs/web3.md) includes offline tests with both v3
and legacy v1 clients and a command to generate a regression test.

### Replay both incidents through Solana Kit

The [reference flow](./docs/solana-kit.md#reproduce-the-two-incidents)
uses the real Kit client with synthetic responses in memory. Install the
isolated dependency once, then run either pipeline offline.

```sh
npm ci --prefix integration/kit --ignore-scripts --no-audit --no-fund
node integration/kit/export.mts | node cli.ts
node integration/kit/export.mts --late-confirmation | node cli.ts
```

In the first report, `quote` was skipped and `swap` has a closed validity
window with unknown execution. The second run adds a later observation of
confirmation for `swap`. Only its finding changes. No transaction is submitted.

### Verify the full checkout locally

Install the pinned development dependencies once from the registry or a warm
npm cache. Repeat the relevant install when a lockfile changes.

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm ci --prefix integration/kit --ignore-scripts --no-audit --no-fund
npm ci --prefix integration/web3 --ignore-scripts --no-audit --no-fund
npm run verify
```

`npm run verify` runs offline after setup. It checks the examples, SDK,
CLI, types, schemas, standalone skill, browser tools, a clean package
installation and the isolated Kit and web3.js integrations. Run it before merging.
The [optional GitHub check](.github/workflows/test.yml) uses the same
command on relevant updates to the public `main` branch.

## What the CLI tells you

| Synthetic attempt | Input evidence | Finding | Next check |
| --- | --- | --- | --- |
| `quote` | Custom 6001 on instruction 2 and an explicit skip | `send_skipped` | Check the program's definition of 6001 |
| `swap` | RPC accepted, validity window closed, later history lookup missed | `window_closed` | Reconcile the original attempt. Execution remains unknown |

Try removing the `send_skipped` record from a copy of the [sample](./examples/attempts.json).
The first finding changes to `unknown`. A simulation error alone leaves the
app's next action open.

The CLI accepts one nonempty JSON array on stdin, up to 1 MiB. It writes
`{ "version": 2, "attempts": [...] }` to stdout. Exit code 0 means the
replay ran successfully, including unresolved cases. Invalid input exits
with code 2 and a short stderr message. See the [event reference](./.agents/skills/firebell-triage/references/events.md)
for accepted fields. Keep private data out of IDs and input files.

## Integrate with a tool or agent

Pass the same nonempty array to `replayReport(input)` in the SDK or to the
CLI on stdin. Both produce the [same JSON report](./examples/report.json).
Use `attemptId`, `code` and `evidence` to make decisions. Wording can change.

The [v2 input](./schemas/v2/input.json) and [v2 output](./schemas/v2/output.json)
schemas ship with the SDK and the portable skill. See the [versioning guide](./docs/json-v2.md)
for import paths, error handling and migration.

## Use the agent skill

Open the checkout in Codex and try this with the [Firebell triage skill](./.agents/skills/firebell-triage/SKILL.md).

> Use $firebell-triage on examples/attempts.json. What happened to each attempt? Cite the rows and explain what is still unknown.

To use it in another project, run `node scripts/build-skill.mjs` here.
Copy the resulting `dist/firebell-triage` folder into that project's
`.agents/skills/` directory. The portable copy contains the CLI, SDK, license
and a synthetic sample. It runs locally on Node.js without installing packages.
An agent reading a file can still see its contents. Use only synthetic or
sanitized inputs that you are comfortable sharing with that agent.

## Use the SDK

The [public entry point](./sdk.ts) accepts normalized app observations. Try
this in the checkout with Node or import the same functions from a locally
packed copy of `@ktsourdi/firebell-replay`.

```ts
import { createKitAttempt, inspectAppLogs } from "./sdk.ts";

const attempt = createKitAttempt("swap-1");
attempt.rpcAccepted();
attempt.deadlineReached();
const [early] = inspectAppLogs(attempt.snapshot());
console.log(early.code, early.nextCheck); // unknown, look for a matching status

attempt.signatureStatus({ value: [{ confirmationStatus: "confirmed", err: null }] }, true);
const [late] = inspectAppLogs(attempt.snapshot());
console.log(late.code, late.evidence[0].index); // confirmed, 2
```

`inspectAppLogs` validates the whole array and returns one report per attempt
in first-seen order. Each report has an `attemptId`, `code`, `title`, `detail`,
`evidence` and a nullable `nextCheck`. Evidence cites zero-based input indices,
even if records arrive out of order. Equal timestamps preserve input order.
The [Kit guide](./docs/solana-kit.md) shows where to record the observations
in an existing app using recent blockhashes. The app associates each status
with its own attempt. Firebell cannot verify that mapping or fetch missing data.

### Build a local package

To use the SDK in an ESM project, run `npm install @ktsourdi/firebell-replay`.
To test a change before it is released, run the following in the checkout.
It builds an ESM tarball with TypeScript declarations.

```sh
npm ci --ignore-scripts
npm run typecheck
npm run test:schemas
npm pack
```

In another ESM project, run `npm install /path/to/ktsourdi-firebell-replay-0.1.0-alpha.9.tgz`
and import from `"@ktsourdi/firebell-replay"`. Local verification runs
`scripts/check-package.mjs`, which installs the tarball in a fresh
temporary project and checks both types and runtime behavior.

See the [changelog](./CHANGELOG.md) before upgrading. Reports changed in alpha.6.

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

## Try the app-log adapter

Run `node example-app.ts` with Node.js 24. It converts two synthetic app
attempts into inputs for the existing incident classifier. Expect
`quote · send_skipped` and `swap · window_closed`.

To try the same path with an app, emit allowlisted [`AppLog`](./app-logs.ts)
records at the call sites you already control. Give each send attempt an
opaque local ID (1–31 ASCII letters, digits, underscores or hyphens, or a
hyphenated UUID) and timestamp observations with the same elapsed-time clock.
Associate status observations with the correct attempt before passing them
to `diagnoseAppLogs`. An explicit decision to skip a send requires its own
record. A missing RPC status alone leaves the outcome unresolved.

The adapter checks normalized records at runtime and rejects unexpected
fields. Use `parseAppLogs` to validate decoded JSON. Keep signatures, wallet addresses, raw
transactions and free-form logs out of the records. The adapter does not send,
confirm, or retry transactions.

## Feedback

Want to test the tool with another developer? The [paired trial guide](./trials/facilitator.md)
compares two synthetic cases with and without Firebell. Participants should
start with the [task only](./trials/participant.md) to avoid seeing the answer key.

For a guided browser session, build two standalone HTML files in the checkout.

```sh
npm ci --ignore-scripts
npm run build:trial
```

Open `dist/firebell-trial.html` in a browser. The file runs the SDK locally
on the two built-in cases, rotates their order and times each round. Participants
need no terminal or installation. A facilitator scores the verbal answers and
can save an anonymous CSV. Keep results private and outside the repository.

Open `dist/firebell-results.html` separately to [review the browser exports](./trials/facilitator.md#review-browser-results).
The facilitator can compare eligible pairs and save a summary without uploading
the files. Use **Try synthetic data** to explore the report before the first session.

If you find a case the replay misses, [report a synthetic case](https://github.com/ktsourdi/firebell-replay/issues/new?template=replay-case.md).
The [roadmap](./ROADMAP.md) lists the evidence we need for the next release.
Keep wallet addresses, signatures, private logs and credentials out of examples.

## License

[MIT](./LICENSE)
