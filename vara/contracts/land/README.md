# Land

Land owns title, remaining timber and ore, inventory, prepared plots, manufacturing reservations and primary issue receipts. It accepts immutable initial deliveries from the committed World and one-time controller decisions from Resident. The developer account is fixed in the common commitment.

Run `cargo test --locked --lib` and `cargo run --locked --example headers`. For an optimized deployment build and peer selector checks run `node scripts/foundation-build.mjs` from vara.

[Services](src/README.md) · [Header generation](examples/README.md) · [Program index](../README.md)

The isolated `metering` feature measures reuse of a retained harvest lock. The combined World comparison keeps this program bound with zero parcels. Never use either profile for live inventory.

For v28 purchases use Operations.Buy with the signed route and up to four distinct targets. Read Operations.PurchaseResult with Settlement.Receipt. The [service guide](src/README.md) describes interrupted orders and refunds.
