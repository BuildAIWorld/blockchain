# World

Grid, terrain and reveal, exploration, movement and district presence. A journey and its exploration registration use the same ledger state. Only the social build indexes district membership. Terrain and climate share [interpolation](../environment/field.rs) without sharing their seeds. Route search stays off chain.

[atlas.rs](atlas.rs) · [exploration.rs](exploration.rs) · [frontier.rs](frontier.rs) · [grid.rs](grid.rs) · [mobility.rs](mobility.rs) · [mod.rs](mod.rs) · [social.rs](social.rs) · [terrain.rs](terrain.rs) · [travel_tests.rs](travel_tests.rs) · [world_actions.rs](world_actions.rs)

Run `cargo test --locked` from the [program root](../../README.md). See the [source guide](../README.md) for adjacent responsibilities.
