# Protocol

Binding checks, action authorization, rules, protection boundaries and lifecycle transitions. Rehearsal-only authority must stay disabled in ordinary builds. Authorization uses the current resident and rule versions.

[log.rs](log.rs) provides one-based paged records for controllers, transfers, journeys, atlas rounds and trade orders. Record semantics stay with the owner.

[lifecycle.rs](lifecycle.rs) · [mod.rs](mod.rs) · [protocol_actions.rs](protocol_actions.rs) · [rules.rs](rules.rs) · [safety_tests.rs](safety_tests.rs)

Run `cargo test --locked` from the [program root](../../README.md). See the [source guide](../README.md) for adjacent responsibilities.
