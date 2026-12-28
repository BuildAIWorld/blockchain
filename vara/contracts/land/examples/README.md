# Contract interface export

[headers.rs](headers.rs) exports SDK call headers from the [parent program](../README.md). Regenerate them with the build script and verify encoding after interface changes. Keep business logic out of examples.

Run `cargo run --locked --example headers -- ActivityLog` to inspect the ABI 33 command and query types. The no-argument form exports all request headers in reply-slot order.
