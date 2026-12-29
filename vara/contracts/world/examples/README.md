# World call headers

Run `cargo run --locked --features rehearsal --example headers` from the [program root](../README.md). The output maps service methods to Sails request headers for the isolated test.

The [map exporter](map.rs) runs with `cargo run --locked --example map` and includes the common registration service. [Land](../../land/examples/README.md) exports Estate and Operations.

Run `cargo run --locked --example map -- WorldActivity` to inspect the command and query types. The no-argument form exports all request headers in reply-slot order.

Run `cargo run --locked --example map -- Partitions` for the ABI 42 storage directory and retries at service 3. Pass `GeographyView` and `WorldAtlas` separately to inspect the compact tuples.

The map example includes WorldRecords and Positions after WorldActivity. Keep older numeric service routes fixed.
