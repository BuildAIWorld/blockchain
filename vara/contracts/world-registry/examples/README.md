# Registry headers

[headers.rs](headers.rs) reads the package library. Run `cargo run --locked --example headers` to list Directory and Admission. The [deployment build](../../../scripts/foundation-build.mjs) verifies the service headers used by Governance and Workshop against the deployed program.

[legacy.rs](legacy.rs) reads the historical combined registry only for the v26 interface comparison. It cannot supply the active service list.
