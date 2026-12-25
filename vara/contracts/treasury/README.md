# Official treasury and hybrid burn vault

Optional slot 10 foundation program receiving L2 revenue splits and external or Council deposits. Supports hybrid burns: governance approves and locks an amount with a delay window; finance may sign immediately for irreversible burn, expiry triggers automatic burn, or a new governance vote may cancel before expiry. Under G1 single-wallet genesis, the founder initializes as finance and may transfer finance authority to an independent multisig. Run `cargo test --locked --lib` and `cargo run --locked --example headers` here.

[Parent guide](../README.md) · [Contributor instructions](../../../AGENTS.md)
