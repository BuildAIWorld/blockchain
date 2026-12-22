# Resident governance bond

An isolated DEV world must bind this program explicitly at genesis. Each address may lock one bond of 1 TVARA for 300 Gear blocks (about 15 minutes). Only the original payer can withdraw after maturity. Governance reads eligibility from Stake.Position. Locking requires registry activation. Run `cargo test --locked --lib` and `cargo run --locked --example headers` here. There is no administrator, slashing, yield, or automatic renewal.

[Parent guide](../README.md) · [Contributor instructions](../../../AGENTS.md)
