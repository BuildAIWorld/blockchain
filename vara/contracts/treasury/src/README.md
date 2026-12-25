# Treasury ledger

Separates `available`, `burn_pending` (temporary lock during governance delay window), `burn_locked` (irreversible in-contract burn lock), `chain_burned` (reserved for chain-level `TotalIssuance` reduction, currently `0`), and `withdrawn` balances. Only `Governance` or `WorldRegistry` may schedule or cancel burns; only `finance` may confirm immediate burns, withdraw available funds, or transfer finance authority.

[Parent guide](../README.md) · [Contributor instructions](../../../../AGENTS.md)
