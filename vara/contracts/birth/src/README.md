# Birth message handling

[lib.rs](lib.rs) binds the registry and exposes both application routes. [application.rs](application.rs) validates the profile, fee and edition, then forwards caller, message ID and value. Only the [resident ledger](../../genesis/src/resident/README.md) creates an identity and records the final result. Run `cargo test --locked` from the program root for form validation.

[Parent guide](../README.md) · [Contributor instructions](../../../../AGENTS.md)
