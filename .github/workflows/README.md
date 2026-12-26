# Continuous integration

[ci.yml](ci.yml) runs on pushes and pull requests. It checks out the full Git history without persisting credentials, installs locked dependencies on Node.js 24, compiles the SDK, and runs offline tests. It never signs or publishes transactions.

The offline [ABI checks](../../vara/scripts/abi.mjs) use Git to read the Genesis and WorldRegistry sources at commit `6852d7b650eb0340dffa4eea5e1b6b6f6217be11`. A shallow clone may lack that snapshot.

Rust tests and verification of the five Wasm artifacts run separately with the [pinned toolchain](../../vara/README.md).

## Trusted publishing

[Publish npm](publish.yml) accepts stable release tags such as vara-sdk-v2.0.0. Select Run workflow on main with the exact proposed tag for a read-only rehearsal. [Package verification](../release.mjs) checks the manifest, allowed files, SHA-512, installation, runtime and declarations for all four entries. The two direct browser variants are exercised separately from default imports. Only an authorized administrator may create an immutable release tag after verification. Branch updates and manual runs cannot publish.

Bind the package to BuildAIWorld/blockchain and publish.yml on npm with direct publish permission. The publish job has no checkout or npm token. It checks the archived bytes and uses OIDC. A separate job verifies the public registry. If the registry is slow, inspect the exact version before retrying. Never move the tag or publish different bytes under an existing version.
