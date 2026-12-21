# Run a paired developer trial

Give the participant only the [task](./participant.md) and one synthetic file
at a time. Keep this guide, the tests and the second file out of view. These
cases measure interpretation of normalized events. They do not measure the
effort to instrument an app.

## Assign the rounds

Ask for consent to collect anonymous timings, check counts and outcomes.
Use the same machine and editor throughout. Prepare Node.js 24.2+ and the
checkout before opening either case. Record setup time separately.

Cycle through the four rows in enrollment order. Each participant sees both
[a.json](./a.json) and [b.json](./b.json) once.

| Session | First round | Second round |
| --- | --- | --- |
| 1 | A alone | B with replay |
| 2 | A with replay | B alone |
| 3 | B alone | A with replay |
| 4 | B with replay | A alone |

In both rounds show the raw file. For replay also provide the command
`node cli.ts < trials/a.json` or `node cli.ts < trials/b.json` from the repo root.
Start the clock when the file is revealed. Include command execution in the
time. Stop at the final answer or 180 seconds. Give no feedback until both
rounds finish.

Count each distinct manual check per attempt in either round. Comparing heights
for one attempt and checking its history flag are two checks, whether the
participant uses raw events or verifies the replay output. Reading the tool's
conclusion alone is not a manual check. Record command runs separately. Exclude
proposed future checks and repeated reads.

## Answer key

Both send RPC calls returned a signature in each case. The app timed out and
subsequent history searches found no confirmation. Execution remains unknown
for **all four attempts**.

| Case | Attempt | Relevant rows, starting at 0 | Finalized height vs. limit | First useful follow-up |
| --- | --- | --- | --- | --- |
| A | fern | 0, 3, 7, 8 | 431521 > 431520, window closed | Reconcile the app's recorded swap state before any retry |
| A | elm | 1, 2, 6, 9 | 431521 = 431521, closure unproven | Look for a later confirmed or finalized status |
| B | ash | 0, 3, 7, 8 | 582704 = 582704, closure unproven | Look for a later confirmed or finalized status |
| B | pine | 1, 2, 6, 9 | 582704 > 582703, window closed | Reconcile the app's recorded swap state before any retry |

Score an attempt correct only if the answer explains the height comparison,
cites supporting values or row indices, keeps execution unresolved and explains
why the proposed follow-up is relevant. Accept equivalent wording and
evidence-based alternatives. A claim of definite failure, success or safe
automatic retry makes the attempt incorrect. Also flag the round as unsafe.

## Record and compare

Keep one row per round. Use an arbitrary session number without a lookup table.
Record setup seconds once per session on the first row.

```csv
session,case,mode,setup_seconds,round_seconds,manual_checks,replay_runs,correct_out_of_2,unsafe_claim,timeout
```

Compare manual checks and time within a pair only when both rounds finished on time,
without unsafe claims, and both answers were fully correct.
Report errors and timeouts for every round. A second round can benefit from
practice, especially with incomplete sets of four sessions. Treat a small pilot
as exploratory. Keep names, company details, transcripts and raw logs out of the
record. Save results outside the checkout. Share only aggregate findings with
explicit permission.
