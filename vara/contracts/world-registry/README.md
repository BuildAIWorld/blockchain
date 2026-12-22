# World registry

The [library](src/lib.rs) and deployment target both use [entry.rs](src/entry.rs) and [Admission](src/permissions.rs) for ten committed roles. Run `cargo test --locked --example foundation` and `cargo run --locked --example headers`. The [separate charter](../governance/README.md) makes decisions. The registry records them and forwards only the committed scope.

## Historical combined program

The [v26 source](src/legacy.rs) is only used for the legacy header comparison. That world bound one global first-generation ledger and birth entry. The registry verifies addresses and binding messages, then issues a fixed grant. It holds no business funds and cannot replace the genesis ledger. See the [rule matrix](../README.md#genesis-rule-levels).

The [source guide](src/README.md) separates directory proofs and admission from charter decisions, technical review and office rotation. These services shared the original registry address and constructor. They are absent from the active library.

| Interface | Responsibility |
| --- | --- |
| [v16](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v16-abi.md) | Anchor the world clock to initial authorization. |
| [v17 clock v2](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v17-clock.md) | Fix one game day at 560 blocks (about 28 minutes). |
| [v18 clock v3](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v18-clock.md) | Start at world midnight at the grant height. Timestamps record dates only. Quotes, safety delays, and historical proofs use block numbers. |
| [v19](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v19-abi.md) | Query global coordinates and logical partitions. |
| [v20](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v20-abi.md) | Deliver verified issuer terms or revocations only to the fixed world ledger. Ordinary worlds have no governance address. |
| [v24 manifest](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v24-abi.md) | Commit up to 32 reserved businesses in the shared genesis salt. Deployed programs must attest their binding. A project wallet cannot add entries. |
| [v25 governance](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v25-abi.md) | Bind an optional charter in the genesis salt for isolated exercises. Governance decides workshop admission. Only the original output program can attest sealing or cancellation. Query complete decisions by serial. |
| [v26 Offices](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v26-abi.md) | Rotate offices by generation and unique decision ID. Historical founder, incumbent, and treasury controller are distinct. An empty committee blocks G2. The preset pair is for isolated exercises. The earlier technical transfer call only creates a decision. Execute through `Finish`. |

[Parent guide](../README.md) · [Contributor instructions](../../../AGENTS.md)

## Foundation profile

`cargo test --locked --example foundation` verifies the separate [directory](src/directory.rs). Its ten slots bind six required programs and any enabled optional programs before the clock can start. Run `cargo run --locked --example headers` for headers. The ordinary reference build is compiled separately. No governance decision is exported by the foundation profile.
