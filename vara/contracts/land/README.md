# Land

The ABI 44 vault build uses the [pinned Partition binary](../shared/partition_code.rs) for 1024 × 1024 title and balance scopes and groups of 1,048,576 resident inventories. Land keeps pending changes through acknowledgement. It retains open orders and pending delivery. [Closed records](src/archive.rs) use independent history programs.

ABI 44 keeps a cumulative World checkpoint of generated wood and ore and reads immutable evidence through the bound World on demand. Delivery.Allocation counts disclosed parcels and distinct modified coordinates. Ownership allocates a title. Harvest allocates a remaining-stock row, including exhausted deposits. Untitled parcels use category 1. First sale has no terrain filter. Harvesting on untitled parcels opens at the priority deadline. Titled parcels use the current owner or assigned user and existing restrictions.

Land owns title, remaining timber and ore, inventory, prepared plots, manufacturing reservations and primary issue receipts. It accepts cumulative issuance from the committed World and one-time controller decisions from Resident. The developer account is fixed in the common commitment.

Run `cargo test --locked --lib` and `cargo run --locked --example headers`. For an optimized deployment build and peer selector checks run `node scripts/foundation-build.mjs` from vara.

[Services](src/README.md) · [Header generation](examples/README.md) · [Program index](../README.md)

For purchases use Operations.Buy with the signed route and distinct targets within the current World limit (initially 12, at most 1024). Read Operations.PurchaseResult with Settlement.Receipt while active and Records.Lookup after archival. The [service guide](src/README.md) describes interrupted orders and refunds.

Land journals successful primary purchases, harvests and clearing. A partial award contributes one record with only the awarded IDs. Travel and payment alone cannot create that record. See the [service guide](src/README.md) and [type export](examples/README.md).
