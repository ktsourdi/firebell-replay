# Normalized event reference

Every row needs an opaque local `attemptId` (1–31 ASCII letters, digits,
underscores or hyphens, or a hyphenated UUID), a finite nonnegative `elapsedMs`, and an `event`.
Use a fresh ID per attempt. Keep the original order for timestamp ties.
The caller associates each status with the correct attempt before export.
Only include the fields in the table in addition to the three required ones.

| Event | Additional fields | When to record |
| --- | --- | --- |
| `simulation_error` | `instructionIndex` (0–255), `customCode` (0–4294967295) | Custom instruction error, both integers |
| `simulation_other_error` | None | Other simulation error |
| `simulation_succeeded` | None | Simulation returned no error |
| `send_skipped` | None | App explicitly chose to skip submission |
| `send_uncertain` | None | Send attempted, no usable answer (timeout, abort, dropped connection, gateway error) |
| `send_rejected` | None | Send RPC explicitly answered with an error |
| `blockhash_observed` | `lastValidBlockHeight` | Bound for the recent blockhash actually used |
| `rpc_accepted` | None | Send RPC returned a signature |
| `deadline_reached` | None | Local app deadline elapsed |
| `finalized_height` | `height` | Block height read at finalized commitment |
| `status_missing` | `historySearched` (boolean) | Matching lookup returned a null entry |
| `confirmed` | `execution` (`"success"` or `"error"`) | Confirmed or finalized status with a known execution result |

Use `send_uncertain` when a rejection and a lost response look the same.
Heights must be nonnegative safe integers. A failed RPC request is different
from a null result. Omit processed statuses. Durable nonces are out of scope.
The CLI returns the local ID verbatim. Keep identifying values out of it.

```json
[
  { "attemptId": "a", "elapsedMs": 20, "event": "rpc_accepted" },
  { "attemptId": "a", "elapsedMs": 5000, "event": "deadline_reached" }
]
```
