# Automatic diagnostics for one attempt

Use `createAttemptMonitor` when the backend already sees the send response,
deadline and signature status. Wire those call sites once. The monitor
delivers notices as observations arrive, without an agent, a scheduled job
or a Firebell server. It never sets a timeout, polls an endpoint or submits
a transaction. The app supplies its own observations and delivery handler.

In a source checkout, use Node.js 24.2+ and run `node example-monitor.ts`.
The [example](https://github.com/ktsourdi/firebell-replay/blob/main/example-monitor.ts)
is synthetic. It produces four notices in arrival order.

| Attempt | Trigger or notice | Interpretation |
| --- | --- | --- |
| A | `deadline_reached` | The screen stopped waiting. Execution is unknown. |
| B | `confirmed` | B succeeded. This does not resolve A. |
| A | `window_closed` | A's finalized height exceeded the limit. The earlier lookup predates this observation. |
| A | `status_lookup_failed` | The next request got no response. A still needs a successful history lookup. |

The example exports two separate streams of information. The callback
includes lookup failures. The optional [snapshot](./json-v2.md) contains
only validated replay events. Use [`onObservation`](./regression.md#capture-an-incident)
to keep a replayable input sequence that includes transport failures.

## Connect an existing Solana Kit client

In a checkout import from `./sdk.ts`. After installing the local SDK tarball
import from `@ktsourdi/firebell-replay`. Create the monitor when the attempt
starts. Use a fresh opaque ID for each retry. Keep the signature and its
mapping to the attempt in your app.

```ts
import { createAttemptMonitor } from "@ktsourdi/firebell-replay";

const attempt = createAttemptMonitor("swap-1", {
  onNotice(notice) {
    if (notice.kind === "diagnosis") {
      const { code, detail, nextCheck } = notice.report;
      console.log(notice.trigger, code, detail, nextCheck);
    } else {
      console.log(notice.kind);
    }
  },
});

// Call these at the corresponding existing application boundaries.
attempt.blockhash(latest);    // the recent blockhash response actually used
attempt.rpcAccepted();        // only after the send RPC returned a signature
attempt.deadlineReached();    // only when the app stopped waiting

// Instead of rpcAccepted, when the send returned no signature.
attempt.sendUncertain();      // no usable answer, it may have been sent
attempt.sendRejected();       // the RPC answered with an explicit error

// Replace the await at an existing single-signature lookup.
const history = true;
const pending = rpc.getSignatureStatuses([signature], { searchTransactionHistory: history }).send();
const result = await attempt.watchStatus(pending, history);
```

Here `latest`, `rpc` and `signature` belong to the host application.
`watchStatus` observes an already started promise once. It returns the same
resolved value or rethrows the original rejection. Keep the app's normal
error handling. For a lookup already handled elsewhere use
`attempt.signatureStatus(result, history)` on success or
`attempt.statusLookupFailed(history)` on rejection. Use one recording path
per observation.

If a lookup reported the signature as `processed` and the validity window
then closed, `window_closed` and `history_miss` notices carry
`processedSeen: true`. A null answer can come from an RPC node that is behind,
so repeat the history lookup through another RPC before considering a retry.
Without the field, no such sighting was recorded. That is no proof that the
transaction never reached a node.

```ts
if (notice.kind === "diagnosis" && notice.processedSeen) holdRetry(notice.report.attemptId);
```

Here `holdRetry` belongs to your app. The sighting supplies no execution
evidence and leaves the diagnosis code unchanged. `snapshot()` and the
JSON report omit it. Capture it with [`onObservation`](./regression.md#capture-an-incident).

A successful lookup with a single null entry can supply a `status_missing`
row. A rejected request contributes no status. A later successful result
may still resolve execution. No notice grants permission to resend.

## Connect a web3.js client

The same monitor accepts [web3.js Connection results](./web3.md). Pass the
promise from `getSignatureStatus(signature, config)` or a one-signature
`getSignatureStatuses([signature], config)` to `watchStatus`. Use the actual
`searchTransactionHistory` setting. Keep separate monitors for retries.

## Connect structured backend events

Map the known fields at the point where your app handles the event. The
example adapter uses one monitor per attempt and a switch over app event
types. Never pass through unfiltered event objects. Use elapsed milliseconds
relative to the same attempt, including for late arrivals.

```ts
attempt.observe({ attemptId: "swap-1", elapsedMs: 200, event: "rpc_accepted" });
attempt.observe({ attemptId: "swap-1", elapsedMs: 5000, event: "deadline_reached" });
attempt.statusLookupFailed(true, 5500);
```

This is an alternative input path to the Kit recorder above. `observe`
rejects unsupported fields and mismatched IDs with a TypeError. The app must
attach the correct ID in the first place. A failed lookup has no JSON event
type, so it uses its own method. The above example supplies the history
flag and the elapsed time without passing the exception or a URL.

## Forward to an existing span

The optional mapper works with an active
[OpenTelemetry JavaScript span](https://opentelemetry.io/docs/languages/js/instrumentation/).
Use the app's own span for this attempt and end it in the app as usual.

```ts
import { createAttemptMonitor, toSpanEvent } from "@ktsourdi/firebell-replay";

const attempt = createAttemptMonitor("swap-1", {
  onNotice(notice) {
    const { name, attributes } = toSpanEvent(notice);
    span.addEvent(name, attributes);
  },
});
```

The mapper returns a name and a small set of fields. It omits attempt IDs,
signatures, raw errors and diagnostic prose. The host controls sampling,
retention and any external export. Keep the span recording for the observations
you want to capture, or route later notices to a logger.

| Event name | Attributes |
| --- | --- |
| `firebell.diagnosis` | `firebell.code`, `firebell.trigger`, `firebell.evidence_count`, and `firebell.processed_seen` when true |
| `firebell.status_lookup_failed` | `firebell.history_searched` |
| `firebell.capacity_reached` | `firebell.max_events` |

## Delivery and limits

- Normal progress is quiet, including a lost or rejected send until the app
  records its deadline. Diagnosis triggers include `deadline_reached`,
  `send_skipped`, `window_closed`, `history_miss` after closure,
  `confirmed`, `executed_with_error` and `conflict`. Repeated polling with
  unchanged advice stays quiet. Delayed evidence can revise a finding.
- Repeated lookup failures with the same history setting produce a single
  notice until a new lookup result arrives. A status without a confirmation
  level ends the failure streak. It supplies no execution evidence.
  Failures are separate from replay evidence. Snapshot indices are local to the
  attempt. Retained rows keep their ingestion order.
- The monitor replays a bounded list on each accepted row. It is intended for
  short attempts. Consecutive polls are compacted. The monitor keeps the
  highest finalized height and the latest miss for each history setting.
  Another kind of row or a diagnosis notice settles them, so evidence
  indices already delivered stay valid. `onObservation` still receives every poll.
  If older events arrive after compaction, the finding may stay unresolved
  until the next poll. It never becomes more certain than the full history.
- The default `maxEvents` is 128 retained rows. The next row that needs
  space emits `capacity_reached` once. The monitor then stops collecting and
  `stopped` is true. Treat the snapshot as incomplete. Discard the monitor when the
  app finishes tracking that attempt.
- Both handlers are called synchronously. Keep them short. Returned promises
  are not awaited. A throw or rejected delivery increments `deliveryErrors`.
  If recording a watched result fails, `observationErrors` increments and
  the original RPC outcome passes through. There is no queue or redelivery.
- Reports in notices use the same codes and evidence as the [v2 JSON report](./json-v2.md).
  The live callback types belong to the alpha SDK. They are separate from
  the versioned CLI JSON contract.
