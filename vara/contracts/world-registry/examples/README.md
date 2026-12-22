# Registry headers

Run the [build script](../../../scripts/contract.mjs) to generate SDK headers from Sails metadata. [headers.rs](headers.rs) exports [v26 Offices](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v26-abi.md) on route 7. Compare each header with the interface snapshot during the build.

[directory.rs](directory.rs) exports the separate foundation profile. Use `cargo run --locked --example directory` from the registry directory.

The foundation export includes Directory and Admission. Decision and succession selectors are compared to the Governance and Workshop bindings by the foundation build.
