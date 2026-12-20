# Firebell Replay roadmap

**Question for the alpha** — Can a Solana app developer explain an ambiguous
attempt with fewer manual checks while staying honest about what is unknown?

## Available today

- Replay synthetic wallet, simulation, submission, expiry and confirmation scenarios offline.
- Record a recent-blockhash attempt at [Solana Kit call sites](./docs/solana-kit.md)
  and inspect it with the [TypeScript SDK](./sdk.ts).
- Run the [same sample](./examples/attempts.json) through the CLI or the
  [agent skill](./.agents/skills/firebell-triage/SKILL.md) and follow the evidence back
  to the original input rows.
- Pack a local ESM alpha with declarations and verify a clean consumer install in CI.

## Next milestones

| Priority | Deliverable | How to verify it |
| --- | --- | --- |
| 1 | Reproducible Kit integration | Run a pinned Kit client against a local mock transport in CI. Compare normalized events with the expected reports, including bigint errors and late confirmation. |
| 2 | Stable input and output contracts | Publish machine-readable schemas and fixtures. Reject unsupported fields consistently in the SDK and CLI. Document versioning and migration before changing the wire format. |
| 3 | Independent developer trials | Aim for three independent Solana teams. Record setup time, correct conclusions, checks saved or added and any misleading result. Publish only consented, aggregate findings. |
| 4 | Beta release | Reproduce the SDK install and portable skill from a clean checkout, address trial regressions, and document supported versions, upgrade steps and known limitations. |

These are proposed milestones. The current examples use synthetic data.
The recorder relies on the host app to match status lookups to each attempt.
Durable nonces, live monitoring, transaction submission and automated retries
are outside this alpha.

## Help us test the idea

Use two comparable synthetic cases, one with the app events alone and one
with Firebell. Alternate the order across participants. Ask the developer
to explain what happened, what remains uncertain and what they would check
next. Record the steps taken and time to the first correct conclusion.

A faster answer that mistakes a timeout or missing status for a failed
transaction is a regression. If developers need the same checks with Firebell,
identify the missing observation before expanding the feature set.

[Share a synthetic replay case](https://github.com/ktsourdi/firebell-replay/issues/new?template=replay-case.md)
or contribute a regression test. Start with `node --test *.test.ts` on Node.js
24.2+. For SDK changes also run `npm ci --ignore-scripts`, `npm run typecheck`
and `node scripts/check-package.mjs`.
