# Birth entry program

The [application handler](src/application.rs) forwards signed birth applications to the bound world ledger. [Genesis](../genesis/README.md#initial-authorization) owns resident records and decides whether a birthplace qualifies.

In v13 and v14, `New(world, entry, root, attest)` fixes the ledger, registration header, registry, and attestation header. Only that registry can issue the initial grant. Reject applications and return attached funds before activation or on a scope or generation mismatch. Forward the original sender, message ID, quote conditions, and scope for the ledger's final decision.

The [v14 Selection service](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v14-abi.md) uses `Born` for an original model and `BornEdition` for a specific published edition. Both validate form data, payment, and authorization. The ledger verifies the current version and digest on receipt. Neither entry accepts model files.

[Parent guide](../README.md) · [Contributor instructions](../../../AGENTS.md)
