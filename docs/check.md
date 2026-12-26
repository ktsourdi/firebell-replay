# Check transactions recorded as failed

Did a transaction your system calls failed actually succeed? Give Firebell Check
the signatures. It looks each one up and separates what the chain confirms from
what is still unknown. It works with a backend in any language, with no code changes.

**This command uses the network.** It sends the signatures to the RPC you choose,
along with nothing else from your files. It never sends a transaction and never
needs a wallet or a key. The rest of Firebell Replay runs offline.

## Run it

Use Node.js 24.2 or newer. Export the signatures from your database or logs,
one per line. Blank lines and lines starting with `#` are skipped.

```sh
npx -p @ktsourdi/firebell-replay firebell-check --cluster mainnet < failed.txt
```

In a source checkout, replace `npx -p @ktsourdi/firebell-replay firebell-check`
with `node check.ts`. Both run the same command.

`--cluster` accepts `mainnet`, `devnet` or `testnet` and uses the public Solana
RPC. The public RPC is slow and rate limited. For more than a few dozen
signatures, set `FIREBELL_RPC_URL` to an RPC with full transaction history.
The URL can hold an API key, so Firebell never prints it.

```sh
FIREBELL_RPC_URL="$MY_RPC_URL" npx -p @ktsourdi/firebell-replay firebell-check < failed.txt
```

With both set, the command stops before sending any signature if the RPC is on
a different cluster.

## Read the result

| Outcome | What it establishes | What to do |
| --- | --- | --- |
| `succeeded` | Confirmed or finalized with no execution error | Correct the record before retrying or refunding |
| `execution_error` | Included in a block and returned an error | Read `err`. The failure is real |
| `unsettled` | A node processed it, not confirmed yet | Check again shortly |
| `not_found` | This RPC has no record of it | Not proof of failure. Confirm the blockhash expired and ask an RPC with full history |
| `lookup_failed` | The RPC gave no usable answer | Nothing about the transaction. Run the check again |

A `not_found` result can also mean the signature belongs to another cluster.
The RPC only finds a transaction by its **first** signature, the fee payer's.
Firebell reports what the RPC says. It does not know what your system recorded
or what the transaction was meant to do.

## Use the JSON

Add `--json` for `{ version, cluster, summary, results }`. Each result has
`signature`, `outcome`, `slot`, `confirmationStatus` and `err`, in input order.
`cluster` is `null` for a network Firebell does not recognize, such as a local validator.
This format is separate from the replay report and can change during the alpha.

| Exit code | Meaning |
| ---: | --- |
| 0 | Every lookup finished, whatever the outcomes |
| 1 | At least one lookup failed, or the RPC could not be reached |
| 2 | Invalid input or options |

## Before you paste a list

- Pass up to 1,000 signatures at a time. A line with anything else stops the run
  before any network request. The error gives the line number, not its content.
- A base58 secret key is as long as a signature. Firebell recognizes one and refuses to send it.
- The report contains real signatures, which lead to public wallet activity. Keep it out of public issues.

Found some that succeeded? [Record the ambiguous result as it happens](./monitor.md)
so the next one is not saved as a failure.
