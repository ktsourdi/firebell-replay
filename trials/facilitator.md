# Run a paired developer trial

Give the participant only the [task](./participant.md) and one synthetic file
at a time. Keep this guide, the tests and the second file out of view. These
cases measure interpretation of normalized events. They do not measure the
effort to instrument an app.

Choose either the [browser](#browser-sessions) or the CLI for an entire
session. Keep their results separate. In a guided remote session you can
share the participant screen and operate the controls on request. Stop
sharing before opening the scoring form. Do not record the call.

## Browser sessions

1. In a checkout with Node.js 24.2+, run `npm ci --ignore-scripts` and
   `npm run build:trial`. The resulting `dist/firebell-trial.html` runs offline
   in a modern browser. Only the facilitator needs to build it. To verify the
   build and the session protocol, run `npm run test:trial`.
2. Obtain consent. Use a fresh session number from 1 to 9999 in enrollment
   order. Measure setup in seconds from opening the prepared file to reaching
   the briefing. Exclude consent and build time. Use the same device, screen
   and operator for both rounds. Keep the answer key on a separate screen.
3. Follow the prompts. The file rotates assignments using the table below.
   The clock starts when the events appear. The SDK runs only on **Run replay**.
   Select **Finish round** at the final verbal answer. An unfinished round ends
   at 180 seconds. Tally manual checks privately while listening.
4. Score both rounds after the handoff. Count only answers given before the
   deadline. Review the two rows before choosing **Download CSV**. The file
   stores no data across reloads. **Reset** discards the session and **Next
   session** advances the number. Neither deletes downloaded copies. If a
   session is interrupted, tally that separately and exclude the incomplete
   pair. Never reconstruct a missing answer.

The browser measures interpretation of a prepared table with a one-click
report. Browser setup time does not measure SDK integration effort. Closing
the tab clears unsaved work. The participant view hides the next case, but
both cases are present in the file. Use it for guided sessions only.

## Review browser results

Open the second file, `dist/firebell-results.html`, on the facilitator's
machine. **Try synthetic data** previews a fictional pilot with export
disabled. To review a pilot, select the original CSVs from all its completed
browser sessions together. Keep CLI results separate. File contents alone
cannot establish how a session was run or how many independent teams took part.

Each selection replaces the last. A malformed file or duplicate session
number rejects the entire selection. The summary counts both rounds in
every accepted file, including non-use, mistakes and timeouts. It reports
accuracy per attempt and unsafe claims and timeouts per round. These two
flags can overlap. Median setup time covers all sessions.

For eligible pairs, subtract the replay round from the events-only round
**within each session** before taking the median. Positive differences
indicate fewer seconds or checks with replay. A negative value means more.
`N/A` means there is no eligible comparison. Check the order breakdown and
tally interruptions separately. Even an aggregate can be identifying in a
small pilot. Keep the saved text private until you have permission to share.

## Assign the rounds

Ask for consent to collect anonymous timings, check counts and outcomes.
Use the same machine and editor throughout. For CLI sessions prepare Node.js
24.2+ and the checkout before opening either case. Record setup time separately.

Cycle through the four rows in enrollment order. Each participant sees both
[a.json](./a.json) and [b.json](./b.json) once.

| Session | First round | Second round |
| --- | --- | --- |
| 1 | A alone | B with replay |
| 2 | A with replay | B alone |
| 3 | B alone | A with replay |
| 4 | B with replay | A alone |

For CLI sessions show the raw file in both rounds. For replay also provide the command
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

The browser exports `alone` or `replay` for the assigned mode and 1 or 0
for boolean flags. A replay assignment with zero runs means the participant
had the option and did not use it. Count these sessions in participation,
accuracy and uptake. Report non-use separately. Compare time and manual
checks with actual replay usage only for fully correct pairs where replay
ran and both rounds finished on time without unsafe claims. This selected
subset can favor people who already find the tool useful.
Report errors and timeouts for every round. A second round can benefit from
practice, especially with incomplete sets of four sessions. Treat a small pilot
as exploratory. Keep names, company details, transcripts and raw logs out of the
record. Save results outside the checkout. Share only aggregate findings with
explicit permission.
