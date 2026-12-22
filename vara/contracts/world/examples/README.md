# World call headers

Run `cargo run --locked --features rehearsal --example headers` from the [program root](../README.md). The output maps service methods to Sails request headers for the isolated test.

The ordinary [map exporter](map.rs) runs with `cargo run --locked --example map` and includes the common registration service.

[map.rs](map.rs) exports the active map service headers. The combined profile adds Estate and Operations and omits the normal initial stock delivery service. Generate the matching headers with the same Cargo features as the Wasm.
