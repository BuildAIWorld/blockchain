# Land

Land owns title, remaining timber and ore, inventory, prepared plots, manufacturing reservations and primary issue receipts. It accepts immutable initial deliveries from the committed World and one-time controller decisions from Resident. The developer account is fixed in the common commitment.

Run `cargo test --locked --lib` and `cargo run --locked --example headers`. For an optimized deployment build and peer selector checks run `node scripts/foundation-build.mjs` from vara.

[Services](src/README.md) · [Header generation](examples/README.md) · [Program index](../README.md)

For ABI 31 purchases use Operations.Buy with the signed route and distinct targets within the current World limit (initially 12, at most 1024). Read Operations.PurchaseResult with Settlement.Receipt. The [service guide](src/README.md) describes interrupted orders and refunds.
