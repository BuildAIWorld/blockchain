# Resident call headers

Run `cargo run --locked --features rehearsal --example headers` from the [program root](../README.md). The output maps service methods to Sails request headers for the isolated test.

[people.rs](people.rs) exports the ordinary game services with `cargo run --locked --example people`. Build checks pin the exact cross-program methods.

Run `cargo run --locked --example people -- ActivityLog` to inspect the ABI 33 command and query types. The no-argument form exports all request headers in reply-slot order.
