# Firebell Replay roadmap

**Question for the alpha** — Can a Solana app developer explain an ambiguous
attempt with fewer manual checks while staying honest about what is unknown?

## Available today

- [Check signatures recorded as failed](./docs/check.md) against the chain. Find the
  ones that succeeded without changing the app that sent them.
- Replay synthetic wallet, simulation, submission, expiry and confirmation scenarios offline.
- Explore the [Incident Cookbook](./cookbook/README.md) in the terminal or
  an offline browser. Pause at a specific observation, inspect the evidence
  and test how a later result changes the app's decision.
- [Monitor individual attempts](./docs/monitor.md) as app events arrive.
  Route changes to an existing logger or span, with failed lookups kept
  separate from successful searches that return no status.
- [Generate a Node regression test](./docs/regression.md) from normalized
  observations. Check intermediate notices, cited rows and final outcomes
  across retries, including failed lookups, history misses and late confirmations.
- Record a recent-blockhash attempt with [Solana Kit](./docs/solana-kit.md)
  or a [web3.js Connection](./docs/web3.md). Follow the [example app label](./example-web3.ts)
  from a deadline through a history miss to a late confirmation.
- Run the [same sample](./examples/attempts.json) through the CLI or the
  [agent skill](./.agents/skills/firebell-triage/SKILL.md) and follow the evidence back
  to the original input rows.
- Pack a local ESM alpha with declarations and verify a clean consumer install.
- [Reproduce the two public incidents through Solana Kit](./docs/solana-kit.md#reproduce-the-two-incidents)
  offline. Pipe the sanitized export into the CLI and compare the diagnosis
  before and after a later confirmation observation.
- Record a [lost send response or an explicit RPC rejection](./docs/json-v2.md#record-the-result-of-a-send)
  without treating either one as a failed transaction.
- Validate the [v2 JSON format](./docs/json-v2.md) using the bundled input and output schemas.
  The CLI, SDK and portable agent skill share one report implementation.
- Build a [guided browser trial](./trials/facilitator.md#browser-sessions)
  as one offline HTML file with the SDK and two synthetic cases.
- [Review anonymous browser exports](./trials/facilitator.md#review-browser-results)
  offline, including non-use, unsafe answers and timeouts.

## Next milestones

| Priority | Deliverable | How to verify it |
| --- | --- | --- |
| 1 | Independent developer trials | Aim for three independent Solana teams. Measure the cost of connecting existing events separately from time spent on a second incident. Record wrong conclusions and extra checks. Share only consented aggregates. |
| 2 | Validate the cookbook | Ask an independent developer to reproduce a case and add an assertion for their app. Record missing observations and turn consented patterns into synthetic fixtures. |
| 3 | Beta release | Reproduce the SDK install and portable skill from a clean checkout, address trial regressions, and document supported versions, upgrade steps and known limitations. |

These are proposed milestones. The current examples use synthetic data.
The recorder relies on the host app to match status lookups to each attempt.
Durable nonces, hosted monitoring, transaction submission and automated retries
are outside this alpha.

## Help us test the idea

The [facilitator guide](./trials/facilitator.md) includes two matched files
and a scoring key. Give participants the [task](./trials/participant.md) first.

Use two comparable synthetic cases, one with the app events alone and one
with Firebell. Alternate the order across participants. Ask the developer
to explain what happened, what remains uncertain and what they would check
next. Record the steps taken, time to the final answer and whether it was correct.

A faster answer that mistakes a timeout or missing status for a failed
transaction is a regression. If developers need the same checks with Firebell,
identify the missing observation before expanding the feature set.

[Share a synthetic replay case](https://github.com/ktsourdi/firebell-replay/issues/new?template=replay-case.md)
or contribute a regression test. Start with `node --test *.test.ts trials/*.test.ts` on Node.js
24.2+. Before merging, [verify the full checkout locally](./README.md#verify-the-full-checkout-locally)
using `npm run verify`.
