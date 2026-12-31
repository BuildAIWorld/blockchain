# Registry implementation

[Parent guide](../README.md) · [Contributor instructions](../../../../AGENTS.md)

- [lib.rs](lib.rs) and [entry.rs](entry.rs) expose `Directory` and `Admission` for both the library and release Wasm target.
- [directory.rs](directory.rs) records program attestations from derived peer addresses, verifies the complete role mask, and broadcasts the immutable activation height and timestamp (`Grant`). Signed account calls cannot substitute for program attestations.
- [permissions.rs](permissions.rs) authenticates governance directives for fixed Catalog editions, Land issuer grants/revocations, and Workshop succession proofs. Failed dispatches can be retried without extending deadlines. The seal and abort callbacks use the Governance interface ID, checked against the generated headers by the foundation build.

Directory binds the ordered genesis slots as part of the ABI 41 deployment descriptor. The pre-split registry is available in Git at fa86768.

ABI 43 pins the updated Governance seal and abort headers in permissions.rs. The Land Trade selector is pinned in permissions.rs and verified by the foundation build.
