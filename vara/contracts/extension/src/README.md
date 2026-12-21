# Extension ledger implementation

[lib.rs](lib.rs) reads the Gear sender and height. [approval.rs](approval.rs) checks both approvals and append permissions. [ledger.rs](ledger.rs) tracks principals, inventory, instances, and one-time settlement. [tests.rs](tests.rs) exercises these same transitions.

[Parent guide](../README.md) · [Contributor instructions](../../../../AGENTS.md)
