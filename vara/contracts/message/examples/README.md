# Message interface export

[headers.rs](headers.rs) exports the Sails constructor and route 1 entries plus the exact Presence request used by [Message](../README.md). Run `cargo run --locked --example headers` from the program root. The social build compares this output with the SDK and checks Presence against the compiled ledger interface.
