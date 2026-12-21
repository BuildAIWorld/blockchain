# Workshop implementation

Exchange messages with the registry and ledger. Never trust a controller supplied in call arguments.

[succession.rs](succession.rs) verifies history and per-resident balances and handles write freezes, reconciliation, irreversible sealing, expiry, cancellation, and retries. Scope is limited to the [v25 workshop exercise](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v25-abi.md).

[Parent guide](../README.md) · [Contributor instructions](../../../../AGENTS.md)
