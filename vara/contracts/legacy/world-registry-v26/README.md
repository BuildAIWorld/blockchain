# Legacy WorldRegistry (v26)

[Legacy index](../README.md) · [Active WorldRegistry](../../world-registry/README.md)

Pre-split v16–v26 combined registry that hosted Directory, WorldSky, WorldGrid, Admission, Governance, Review, and Offices in a single program. Kept only for historical ABI metadata checks (`examples/legacy.rs` via `scripts/contract.mjs`).

- `src/`: combined v26 registry implementation (`lib.rs`, `sky.rs`, `spatial.rs`, `admission.rs`, `governance.rs`, `governance/`)
- `examples/`: legacy Sails header exporter (`legacy.rs`)

Active worlds separate these roles into [WorldRegistry](../../world-registry/README.md), [Environment](../../environment/README.md), [World](../../world/README.md), and [Governance](../../governance/README.md).
