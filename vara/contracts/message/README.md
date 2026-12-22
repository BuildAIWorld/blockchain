# World Message

[Program catalog](../README.md) · [Genesis](../genesis/README.md) · [Build and deployment](../../scripts/README.md#static-game)

This standalone program stores public plot conversations for one pinned Genesis program. The constructor sets the world once. Binding exposes it. The contract has no authority to move residents, modify plots or debit inventory. Say takes the transaction source from Gear and accepts no attached value. The sender pays network fees.

The ledger checks the controller, epoch, active permissions, exact plot and position revision in a single Presence request. The returned block height and timestamp identify the moment the resident was there. The Message program checks the response header and full payload, expiry, last accepted sequence and cooldown after resuming. A concurrent identical submission cannot append twice. A later journey leaves the record at the original plot.

Rate returns the last sequence and proof height per resident. Messages returns up to eight records for a plot before an exclusive cursor, newest first. Zero starts at the latest record. The world-wide window holds 256 records. Public transaction data can outlive this window.

Run `cargo test --locked` in this directory. The adapter's social build checks the [implementation](src/README.md), [Sails headers](examples/README.md), ledger request and both code IDs.
