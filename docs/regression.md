# Turn an incident into a regression test

Start with Node.js 24.2+ in a source checkout. The sample uses synthetic data
and runs offline without installing anything.

```sh
node example-monitor.ts --incident | node regression.ts retry.test.mjs
node --test retry.test.mjs
```

You can also use `node regression.ts retry.test.mjs < examples/incident.json`
in a fresh checkout. The generator creates a new file beside `sdk.ts`. Choose
another name if it already exists. Both `npm test` and `npm run verify` pick up
root-level `*.test.mjs` files here.

## What should break?

The [captured inputs](../examples/incident.json) extend the
[monitor example](./monitor.md) with a successful history lookup that
returns no status, followed by a late confirmation. Both attempts eventually
confirm. A test of only the final state would miss all the earlier ambiguity.

| Input index | Observation | Expected notice |
| ---: | --- | --- |
| 2 | A reaches the UI deadline | `deadline_reached`, outcome unknown |
| 5 | B confirms | `confirmed` for B only |
| 6 | A exceeds its blockhash limit | `window_closed`, execution unresolved |
| 7 | A delayed history result predates closure | Quiet |
| 8 | A's next lookup fails in transit | `status_lookup_failed` |
| 9 | A gets a successful history response with no status | `history_miss`, execution still unresolved |
| 10 | A gets a late confirmation | `confirmed` for A |

Try changing just `historySearched` on the **66200 ms** row of the generated
test to `false`. Run the test again. It should fail on the missing
`history_miss` even though both confirmations still arrive. Restore the flag.

The file contains the input and two editable expectations. The generator
takes the current SDK behavior as a starting point. **Review the expected
notices and outcomes independently.** Fix an incorrect expectation by hand
and keep the failing test while fixing the bug. Regenerating on every run
would erase the comparison. Commit only reviewed, sanitized cases.

## Capture an incident

Use one monitor per attempt. Pass the same synchronous collector to all
attempts for one action so the original arrival order survives retries.
This example bounds storage and writes only on an explicit call to `save`.

```ts
import { writeFileSync } from "node:fs";
import { createAttemptMonitor, generateRegressionTest, type IncidentRow } from "@ktsourdi/firebell-replay";

const rows: IncidentRow[] = [];
let overflow = false;
function onObservation(row: IncidentRow) {
  if (rows.length === 1024) overflow = true;
  else rows.push(row);
}

const a = createAttemptMonitor("a", { onObservation, onNotice() {} });
const b = createAttemptMonitor("b", { onObservation, onNotice() {} });
// Connect a and b at your existing observation points.

function save() {
  if (overflow || [a, b].some(m => m.stopped || m.deliveryErrors || m.observationErrors)) {
    throw Error("Incomplete capture. Inspect the collector before saving.");
  }
  writeFileSync("retry.test.mjs", generateRegressionTest(rows), { flag: "wx", mode: 0o600 });
}
```

Call `save()` after the observations you want to test. Discard the collector
when the action ends. Avoid recording new events from inside the collector.
The SDK does not retain a second incident buffer or write files by itself.

For an app with the [local SDK tarball](../README.md#build-a-local-package)
installed, use the bundled command in the app folder.

```sh
./node_modules/.bin/firebell-regression retry.test.mjs < incident.json
node --test retry.test.mjs
```

The installed command and `generateRegressionTest(rows)` import the package.
Use `node regression.ts --package retry.test.mjs` with stdin in a checkout
when preparing a file to move to an app. The source command defaults to
`./sdk.ts`, as does `generateRegressionTest(rows, "checkout")`.

## Test an application decision

The generated assertions check Firebell's interpretation of saved inputs.
To exercise your own code, import your actual UI or backend policy in the
generated file. For example, an app that displays one receipt per attempt
could add this test using its own `showReceipt` function.

```js
import { showReceipt } from "./receipt-policy.js";

test("the retry receipt does not mark the original attempt as paid", () => {
  const before = replayIncident(rows.slice(0, 9)).outcomes;
  assert.equal(showReceipt(before, "attempt-1"), false);
  assert.equal(showReceipt(before, "attempt-2"), true);
  assert.equal(showReceipt(replayIncident(rows).outcomes, "attempt-1"), true);
});
```

The capture cannot check your original signature mapping, reconstruct an
omitted observation or establish whether a resend is safe.

## Format and limits

- Use a nonempty array in arrival order. All [v2 input rows](./json-v2.md)
  work. The generator also accepts three strictly shaped monitor inputs.
  `{"kind":"status_lookup_failed","attemptId":"a","elapsedMs":200,"historySearched":true}`
  records a failed request. `{"kind":"status_processed","attemptId":"a"}`
  resets a streak of failed requests without supplying confirmation evidence.
  Notices after the validity window closes then carry `processedSeen: true`.
  Since alpha.5, `{"kind":"status_indeterminate","attemptId":"a"}` does
  the same for a status object without a confirmation level. These markers
  belong to the alpha incident format. The replay CLI rejects them and
  `snapshot()` omits them.
  A list of notices also omits quiet observations.
- `replayIncident(rows)` returns `notices` in delivery order and `outcomes` in
  first-seen attempt order. The `at` and `evidence` indices are zero-based
  positions in the full input, including rows from other attempts. A null
  outcome code means that attempt had no evidence rows at all. The test
  omits display text so wording changes alone do not break expectations.
- The CLI accepts up to 1 MiB of UTF-8 JSON. Both APIs allow up to 1024
  incident rows overall and 128 retained rows per attempt. Superseded
  polls count toward the first limit only. The CLI requires a
  simple filename ending in `.test.mjs` in the current folder. Invalid input
  or a filename collision exits with code 2. Run the test only after successful
  generation.
- The generator relabels IDs in first-seen order as `attempt-1`, `attempt-2`
  and so on. Times, heights, instruction indices and error codes remain.
  Review these for sensitivity. Keep addresses, signatures, raw logs, RPC
  errors, credentials and identifying data out of captures.
