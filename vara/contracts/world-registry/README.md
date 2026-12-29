# World registry

[Program catalog](../README.md) · [Source guide](src/README.md) · [Contributor instructions](../../../AGENTS.md)

The [library](src/lib.rs) and deployment target both use [entry.rs](src/entry.rs) (`Directory`) and [permissions.rs](src/permissions.rs) (`Admission`) for the ten committed foundation slots. All ten slots bind the six required programs and any enabled optional programs before the activation clock can start.

The [separate charter](../governance/README.md) originates governance decisions; the registry authenticates them and relays only the committed scope to Catalog, Land, and Workshop. It holds no business funds and cannot replace foundational ledgers.

Run `cargo test --locked --example foundation` and `cargo run --locked --example headers` from this directory.

Directory binds the ordered genesis slots as part of the ABI 41 deployment descriptor. The pre-split registry is available in Git at fa86768.
