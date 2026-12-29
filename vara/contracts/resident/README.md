# Resident

[Birth and identity services](src/README.md) accept the original signer and fee, pin one Catalog edition, and request a World position. Only completed deliveries qualify for play. The issuer binds authorizations to the caller, role, resident, epoch and signed action. A transfer cannot pass an outstanding lock.

Run `cargo test --locked --lib` and `cargo run --locked --example people`. The separate `--features rehearsal` fixture exercises message failure and repayment. It cannot be used as the game service.

[Headers](examples/README.md) · [Program catalog](../README.md)

Resident journals completed births after placement. A pending, failed or replayed request cannot generate a second birth notification. See the [service guide](src/README.md) and [type export](examples/README.md).

BirthRules returns one population counter per ordered genesis slot. World confirms the plain and the nearest center before Resident can commit a birth. No terrain exception applies.
