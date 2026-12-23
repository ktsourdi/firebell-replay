# Replay JSON v1

> The SDK and CLI now write [version 2](./json-v2.md). They still accept every
> valid v1 input. This page and the v1 schemas remain for saved v1 reports.
> If a consumer still needs v1 output, build the package from commit
> [`49d7cb1`](https://github.com/ktsourdi/firebell-replay/tree/49d7cb1595fb501eb5546e65e2f4a0cefc24be90),
> the last `0.1.0-alpha.5` source.

The SDK and CLI consume a nonempty array of normalized events and return
a JSON object with `version: 1` and an `attempts` array. The wire version
is independent of the package version. Both schemas are self-contained
JSON Schema Draft 2020-12 documents. They need no remote references.

## Try it in a checkout

```sh
node cli.ts < examples/attempts.json
```

Compare [the input](../examples/attempts.json) with [the v1 report](../examples/report.v1.json).
The current CLI writes the same findings with `version: 2`.
To add a regression check in an application with the SDK installed, use
the same input array and assert on the stable code.

```ts
import { replayReport } from "@ktsourdi/firebell-replay";

const result = replayReport([
  { attemptId: "a", elapsedMs: 120, event: "rpc_accepted" },
  { attemptId: "a", elapsedMs: 5120, event: "deadline_reached" },
]);
if (result.attempts[0].code !== "unknown") throw Error("Unexpected outcome");
```

Import the schemas in an ESM consumer that uses a validator or a form builder.

```js
import input from "@ktsourdi/firebell-replay/schemas/v1/input.json" with { type: "json" };
import output from "@ktsourdi/firebell-replay/schemas/v1/output.json" with { type: "json" };
```

The same files live in [schemas/v1](../schemas/v1/) in the checkout. Use a Draft 2020-12 validator with coercion, defaults and
automatic removal of unknown fields disabled. The SDK performs its own
runtime checks. The schema validator is a development dependency.

## Reading a report

- A new send attempt gets a fresh local ID. IDs appear in output verbatim.
  Exclude personal data, credentials, addresses and signatures.
- The report lists attempts in order of first appearance. Within each attempt
  elapsed time determines observation order. Input order breaks ties.
- Each citation points back to the original input array by zero-based index.
  A later observation may change the finding. Keep the original events for
  replay, since the report includes only the evidence needed for its finding.
- Use `code` for branching. `send_skipped` identifies an explicit app decision.
  `window_closed` describes blockhash validity. Execution remains unresolved
  for both `window_closed` and `unknown`. `confirmed` and `executed_with_error`
  distinguish successful execution from execution with an error.
- Treat `title`, `detail` and `nextCheck` as display text. A null `nextCheck`
  means the tool has no suggested follow-up. Never treat a report as permission
  to send or retry a transaction.

## Validation and migration

The CLI reads up to 1 MiB of UTF-8 JSON. This byte limit applies before
decoding and is separate from the schema. Invalid input returns exit code 2
and no report. A valid unresolved case returns exit code 0. The SDK accepts
decoded values and throws `TypeError` on invalid batches. A schema checks
shape and ranges. It cannot verify that an app correlated the right signature
or that cited rows in a separate file really support a diagnosis.

Existing CLI users can keep their v1 input. SDK users who need the CLI
envelope can replace `inspectAppLogs(rows)` with `replayReport(rows).attempts`
for nonempty batches. The lower-level helpers still accept empty arrays.
An empty batch cannot generate a v1 report.

Pin the schema version in the consumer. Reject unknown output versions.
Changes to fields, allowed values or their meaning require a new version,
separate schemas, example input and output, and migration notes before rollout.
Diagnostic wording and bug fixes within the documented semantics can change
without a version bump. Run `npm run test:schemas` locally to check the published example.
