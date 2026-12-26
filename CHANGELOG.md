# Changelog

Alpha versions can break compatibility. Versions before alpha.9 are not on
npm. Git history covers versions before alpha.6.

## 0.1.0-alpha.9

### Breaking

- The package is now `@firebell/replay`. It was `@ktsourdi/firebell-replay` in the
  GitHub releases. Update imports and saved regression tests to the new name.

### Added

- The package is on npm. Run `firebell-check` with `npx` or install the SDK by
  name. Apart from the name, the code is the same as in alpha.8.

## 0.1.0-alpha.8

### Added

- `check.ts`, installed as `firebell-check`, looks up a list of signatures and
  separates successes, execution errors, missing records and failed lookups.
  It is the only command that [uses the network](./docs/check.md). The SDK, replay
  CLI and agent skill still run offline.

## 0.1.0-alpha.7

### Added

- The cookbook has a ninth case, a retry after a lost send response where both
  payments execute.

### Fixed

- The monitor no longer drops a `processed` status before a later history miss.
  `window_closed` and `history_miss` notices carry `processedSeen: true`, and
  the advice after a miss is to check through another RPC before considering
  a retry. A sighting after closure sends one more notice. The JSON v2 format
  is unchanged. A saved regression test that contains a `status_processed` row
  before or after closure can need its expected notices regenerated.

## 0.1.0-alpha.6

### Breaking

- The SDK and CLI write reports with `version: 2`. Valid v1 input still works
  and gives the same findings. Follow the [migration steps](./docs/json-v2.md#migrate-from-v1)
  before upgrading a consumer that reads reports. There is no option for v1
  output. The [v1 page](./docs/json-v1.md) names the last commit that writes it.

### Added

- `send_uncertain` records a send whose response was lost. `send_rejected`
  records an explicit RPC error. Neither one proves that the transaction failed.
- The attempt recorder and monitor have matching `sendUncertain()` and
  `sendRejected()` methods. The [Kit](./docs/solana-kit.md#record-a-send-that-did-not-return-a-signature)
  and [web3.js](./docs/web3.md#record-a-send-that-did-not-return-a-signature)
  guides show which errors belong to each.
- Attempt IDs can be hyphenated UUIDs.
- The package includes JSON Schemas for v2 input and output. The v1 schemas
  are unchanged.
- The cookbook has two lost-response cases, one that confirms later and one
  whose window closes.

### Fixed

- Frequent polling no longer fills the monitor's 128-row limit with repeated
  unsettled results, which stopped it before a late confirmation arrived.
