# Workshop implementation

[Succession](succession.rs) calls the ABI 40 Residents.Controller selector. Check this binding with `npm run check:foundations` from vara.

Exchange messages with the registry and ledger. Never trust a controller supplied in call arguments.

[succession.rs](succession.rs) verifies history and per-resident balances and handles write freezes, reconciliation, irreversible sealing, expiry, cancellation, and retries. Scope is limited to the [v25 workshop exercise](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v25-abi.md).

[Parent guide](../README.md) · [Contributor instructions](../../../../AGENTS.md)

Registration is the first service. [Craft and Production](lib.rs) use Land Trade on route 7. A successor reads Resident control on route 2. Succession staging uses route 4 and checks the snapshot against both the old program and the installation plan.

The original writer reports cancellation or final sealing only to registry Admission. The successor accepts a matching activation from that registry. Both calls use selectors checked by the foundation build.

ABI 42 pins Trade.Settle and Trade.Issuer for the asynchronous trade ledger. Run the foundation build to compare both embedded selectors with the Land export.
