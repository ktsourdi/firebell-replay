# Security

Firebell Replay is an offline diagnostic tool, with one exception.
[`check.ts`](./docs/check.md) sends the signatures you give it to the RPC you choose.
It refuses input that looks like a secret key. The SDK, CLI, examples and
agent skill never require you to connect a wallet, sign a message or
transaction, verify ownership, or share a private key or recovery phrase.

## Suspicious GitHub notices

Anyone can open a public issue. Treat unsolicited notices about leaked
credentials and wallet verification as untrusted, even when they arrive
through a GitHub notification.

- Leave external links and attachments unopened. Do not run suggested
  commands or sign anything to check a supposed leak.
- Use GitHub's [Report content](https://docs.github.com/en/communities/maintaining-your-safety-on-github/reporting-abuse-or-spam)
  action on the original issue or comment.
- To alert the maintainer, send the GitHub issue number to
  [hello@firebell.dev](mailto:hello@firebell.dev). Omit the suspicious link.

See [Staying Safe on Solana](https://solana.com/learn/staying-safe-on-solana)
for wallet safety guidance.

## Report a vulnerability privately

Email [hello@firebell.dev](mailto:hello@firebell.dev) with the affected
component, version or commit, expected behavior, observed impact and a
minimal synthetic reproduction. Keep security details out of public issues.
Exclude secrets, wallet addresses, real signatures and production logs.
