# Continuous integration

[ci.yml](ci.yml) runs on pushes and pull requests. It checks out this repository without persisting credentials, installs locked dependencies on Node.js 24, compiles the SDK, and runs offline tests. It never signs or publishes transactions.

Rust tests and verification of the five Wasm artifacts run separately with the [pinned toolchain](../../vara/README.md).
