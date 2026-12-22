# Replay JSON v2

The SDK and CLI consume a nonempty array of normalized events and return
a JSON object with `version: 2` and an `attempts` array. The wire version
is independent of the package version. Version 2 adds two send events and
accepts UUIDs as attempt IDs. Valid [v1 input](./json-v1.md) still works.

## Try it in a checkout

```sh
node cli.ts < examples/attempts.json
node cli.ts < examples/lost-send.json
```

Compare the [first input](../examples/attempts.json) with [its report](../examples/report.json)
and the [lost sends](../examples/lost-send.json) with [their report](../examples/lost-send-report.json).

```ts
import { replayReport } from "@ktsourdi/firebell-replay";

const result = replayReport([
  { attemptId: "6f1c2b9e-4d3a-4c58-9b7e-2a1d0f8e5c34", elapsedMs: 10250, event: "send_uncertain" },
]);
if (result.attempts[0].code !== "unknown") throw Error("Unexpected outcome");
```

Import the self-contained JSON Schema Draft 2020-12 documents in an ESM
consumer that uses a validator or a form builder.

```js
import input from "@ktsourdi/firebell-replay/schemas/v2/input.json" with { type: "json" };
import output from "@ktsourdi/firebell-replay/schemas/v2/output.json" with { type: "json" };
```

The same files live in [schemas/v2](../schemas/v2/) in the checkout and in
`references/input.schema.json` and `references/output.schema.json` in the
portable skill. Use a Draft 2020-12 validator with coercion, defaults and
automatic removal of unknown fields disabled.

## Record the result of a send

Record what the app observed. Three events describe an attempted send.

| Event | Record it when | Finding on its own |
| --- | --- | --- |
| `rpc_accepted` | The send RPC returned a signature | `unknown` |
| `send_uncertain` | The app attempted the send and got no usable answer | `unknown`. It may have been sent. |
| `send_rejected` | The RPC explicitly answered with an error | `unknown`. The same signed bytes may have been sent another way. |

- When you cannot tell a rejection from a lost response, use `send_uncertain`.
  A timeout, an abort, a dropped connection and a gateway error are all uncertain.
  The [Kit](./solana-kit.md#record-a-send-that-did-not-return-a-signature) and
  [web3.js](./web3.md#record-a-send-that-did-not-return-a-signature) guides
  show how to separate them.
- A rejection cannot prove that nothing executed. A preflight error can mean
  that the transaction was already processed.
- **Save the signature before sending.** The app has it once the transaction
  is signed. Keep it next to the attempt ID, outside Firebell. A wallet that
  signs and sends in one step may never return it. In that case keep the
  attempt open and check the wallet's activity.
- After any of these events, a finalized height above the recorded limit gives
  `window_closed`. That describes the blockhash and never means the send failed.
  Record the limit before the send, and only for the blockhash in the signed
  transaction. If a wallet may have replaced it, omit it.
- A later confirmation resolves the attempt. Acceptance outranks a lost
  response, and a lost response outranks a rejection.
- `send_skipped` means the app never attempted the send. Combined with any
  attempted send, it is a conflict. Do not add it after a rejection.

## Reading a report

- An attempt ID has 1 to 31 ASCII letters, digits, underscores or hyphens, or
  it is a hyphenated UUID in either case. Other longer values are rejected,
  including Solana addresses and signatures. IDs appear in output verbatim.
  Use a fresh ID per send attempt and exclude personal data and credentials.
- The report lists attempts in order of first appearance. Within each attempt
  elapsed time determines observation order. Input order breaks ties.
- Each citation points back to the original input array by zero-based index.
  A later observation may change the finding. Keep the original events for
  replay, since the report includes only the evidence needed for its finding.
- Use `code` for branching. The five codes and their meaning match v1.
  Execution remains unresolved for both `window_closed` and `unknown`.
- Treat `title`, `detail` and `nextCheck` as display text. A null `nextCheck`
  means the tool has no suggested follow-up. Never treat a report as permission
  to send or retry a transaction.

## Validation

The CLI reads up to 1 MiB of UTF-8 JSON. Invalid input returns exit code 2
and no report. A valid unresolved case returns exit code 0. The SDK accepts
decoded values and throws `TypeError` on invalid batches. A schema checks
shape and ranges. It cannot verify that an app correlated the right signature
or that cited rows in a separate file really support a diagnosis.

## Migrate from v1

1. Keep your input. Every valid v1 row is valid in v2 and gives the same finding.
2. Update consumers of the report. `version` is now 2, `evidence[].event`
   can be `send_uncertain` or `send_rejected`, and `attemptId` can be a
   36-character UUID. Widen any column or validator that assumes 31 characters.
3. If you record a lost response as `rpc_accepted` or leave it out, switch
   to `send_uncertain`. Add `send_rejected` where the RPC gave an explicit error.
4. Point validators at `schemas/v2`. The [v1 schemas](../schemas/v1/) and the
   [v1 report example](../examples/report.v1.json) stay in the package unchanged.
   The SDK and CLI no longer write v1 reports.

Reject unknown output versions. Changes to fields, allowed values or their
meaning require a new version, separate schemas, example input and output,
and migration notes before rollout. Diagnostic wording and bug fixes within
the documented semantics can change without a version bump. Run
`npm run test:schemas` locally to check the published examples.
