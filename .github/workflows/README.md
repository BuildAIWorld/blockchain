# Continuous integration

[ci.yml](ci.yml) runs on pushes and pull requests. It checks out the full Git history without persisting credentials, installs locked dependencies on Node.js 24, compiles the SDK, and runs offline tests. It never signs or publishes transactions.

The offline [ABI checks](../../vara/scripts/abi.mjs) use Git to read the Genesis and WorldRegistry sources at commit `6852d7b650eb0340dffa4eea5e1b6b6f6217be11`. A shallow clone may lack that snapshot.

Rust tests and verification of the five Wasm artifacts run separately with the [pinned toolchain](../../vara/README.md).
