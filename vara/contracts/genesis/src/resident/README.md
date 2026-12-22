# Resident

Birth registration, immutable identity, control epochs, protection and handovers. [Birth](../../../birth/src/application.rs) forwards the original payer and message. The ledger validates the current edition and creates the first position synchronously. A proof does not authorize spending.

[identity.rs](identity.rs) · [mod.rs](mod.rs) · [resident_actions.rs](resident_actions.rs) · [residents.rs](residents.rs) · [security.rs](security.rs) · [transfers.rs](transfers.rs)

Run `cargo test --locked` from the [program root](../../README.md). See the [source guide](../README.md) for adjacent responsibilities.
