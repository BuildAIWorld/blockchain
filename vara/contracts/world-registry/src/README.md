# Registry implementation

[lib.rs](lib.rs) and its tests cover code and address bindings, message origins, first grants, and idempotent retries. Assets and business execution remain in [Genesis](../../genesis/README.md).

- [sky.rs](sky.rs) uses the shared plot numbering and first grant clock for hemispheres, local sunlight, and seasons. The ledger and registry share [solar.rs](../../solar.rs). See [v22 weather](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v22-abi.md).
- [spatial.rs](spatial.rs) resolves logical partitions without granting writes.
- [admission.rs](admission.rs) verifies code, salt, address, and binding. It records nominations and revocations. The world ledger determines their effective height.
- [governance.rs](governance.rs) implements the optional [v25 charter](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v25-abi.md), charter state and cross-program calls. [decisions.rs](decisions.rs) exposes Governance, including voting eligibility, execution and output succession. [motions.rs](motions.rs) checks ballots, proposal digests, quorum and notice.
- [offices.rs](offices.rs) records role changes. [review.rs](review.rs) reads the signed proposal bytes and pending technical nomination. Both operate on the same optional charter tested in [governance_tests.rs](governance_tests.rs). The registry holds no fees, bonds or player inventory.

[v26 Offices](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v26-abi.md) manages G1 and the single technical seat. `TransferReview` only starts a technical proposal. Notice lasts 6 Gear blocks (about 18 seconds). Proposals expire 100 blocks after approval (about 5 minutes). One decision per seat can be active. If an address conflicts across roles, the first effective decision invalidates the others. Tests cover expiry, revocation, delivery safeguards, empty committees, two-seat approval, and stale grants.

[Parent guide](../README.md) · [Contributor instructions](../../../../AGENTS.md)
