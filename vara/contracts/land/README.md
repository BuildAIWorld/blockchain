# Land

ABI 40 stores the initial delivery separately. Delivery.Allocation counts original and mutable rows. Only a successful first harvest or purchase allocates a mutable plot. All original rows and changed rights still reside in this program. Land accepts six fields from World. All untitled parcels use category 1. First sale has no terrain filter. Harvesting on untitled parcels opens at the priority deadline. Titled parcels use the current owner or assigned user and existing restrictions.

Land owns title, remaining timber and ore, inventory, prepared plots, manufacturing reservations and primary issue receipts. It accepts immutable initial deliveries from the committed World and one-time controller decisions from Resident. The developer account is fixed in the common commitment.

Run `cargo test --locked --lib` and `cargo run --locked --example headers`. For an optimized deployment build and peer selector checks run `node scripts/foundation-build.mjs` from vara.

[Services](src/README.md) · [Header generation](examples/README.md) · [Program index](../README.md)

For ABI 31 purchases use Operations.Buy with the signed route and distinct targets within the current World limit (initially 12, at most 1024). Read Operations.PurchaseResult with Settlement.Receipt. The [service guide](src/README.md) describes interrupted orders and refunds.

ABI 33. Land journals successful primary purchases, harvests and clearing. A partial award contributes one record with only the awarded IDs. Travel and payment alone cannot create that record. See the [service guide](src/README.md) and [type export](examples/README.md).
