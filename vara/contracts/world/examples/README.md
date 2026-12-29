# World call headers

Run `cargo run --locked --features rehearsal --example headers` from the [program root](../README.md). The output maps service methods to Sails request headers for the isolated test.

The ordinary [map exporter](map.rs) runs with `cargo run --locked --example map` and includes the common registration service.

[map.rs](map.rs) exports the active map service headers. The combined profile adds Estate and Operations and omits the normal initial stock delivery service. Generate the matching headers with the same Cargo features as the Wasm.

Run `cargo run --locked --example map -- WorldActivity` to inspect the ABI 33 command and query types. The no-argument form exports all request headers in reply-slot order.

Run `cargo run --locked --example map -- Partitions` for the ABI 40 storage directory and retries at service 3. Pass `GeographyView` and `WorldAtlas` separately to inspect the compact tuples.
