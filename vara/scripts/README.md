# Vara program tooling

Build Wasm, export call headers, deploy programs, and run isolated regressions. Confirm the network and whether the command writes the default manifest before running it. Keep game algorithms outside these scripts.

<a name="原生授权测试"></a>

## Native authorization tests

Run from the blockchain root after building the SDK. [project-node.mjs](project-node.mjs) starts a temporary node on a random port and checks the Development network and genesis hash. Use only public local identities. Announcement delay is 30 native blocks (about 90 seconds).

| Command | Coverage |
| --- | --- |
| `node vara/scripts/project-test.mjs` | [Two-of-three baseline](project-test.mjs) and [evidence checks](project-control.mjs). The original game parent also exposes `npm run vara:project:test`. |
| `npm run project:boundary -w @myaiworld/vara` | [Single-wallet creation](project-boundary.mjs), expansion and replacement by current authority without recipient acceptance, oversight and delay |
| `npm run project:restricted -w @myaiworld/vara` | [Payment and appointment](project-restricted.mjs) under restricted proxy types |

[project.mjs](project.mjs) calls [checkIncomingGroup](project-control.mjs) before planning, approving, and executing rotations. It rejects an incoming multisig with announcements or pending signatures and preserves the delay by default. Separate boundary tests exercise vetoing removal of the veto authority and recreating a group without updating the default deployment.

## Isolated worlds

Run the remaining commands from `vara/`. After the build, `node scripts/genesis.mjs --smoke --solo` always uses a fresh temporary node for one founder, an empty committee, resignation, and replacement. Append `--isolated` to other supported smoke runs to avoid the existing instance on port 9944. These tests use public DEV addresses and leave the web deployment untouched. See [v26](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v26-abi.md).

| Smoke flag | Exercise |
| --- | --- |
| `--governance` | Two-seat fixture. [governance-check.mjs](governance-check.mjs) checks the candidate, proposal text, and signatures. [succession-check.mjs](succession-check.mjs) tests incumbent approval, third-party relay, dual handover, and output succession. |
| `--withdraw` with governance | [bond-check.mjs](bond-check.mjs) waits for the full 300-block bond (about 15 minutes) and verifies withdrawal. |
| `--survey` | Refund events for both original payers and all incoming value |
| `--identity` | Transfer control to another wallet and back |
| `--registry` | Registration and surfaces. [travel-check.mjs](travel-check.mjs) exercises [v23](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v23-abi.md) route replay, stale signatures, late refunds, and full rounds with DEV signatures. |
| `--integrated` | Standard build with one genesis reservation. Register a resident before deploying the workshop. |

For the world regression, run `node scripts/contract.mjs --genesis --lifecycle`, then `npm run build`. Use [check-world-wasm.mjs](check-world-wasm.mjs) with the local node to simulate uploading three artifacts and validate instrumentation and construction. Run `node scripts/genesis.mjs --smoke` with one flag at a time in this order: `--registry`, `--survey`, `--integrated`. Never run these shared signers concurrently. See the [v25 headers](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v25-abi.md).

<a name="接口与候选构建校验"></a>

## Interface and build verification

1. Run `node scripts/abi-snapshot.mjs --check [directory]` from `vara/`. [abi-snapshot.mjs](abi-snapshot.mjs) extracts tables and vectors from [versioned documents](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/README.md). Missing or different data fails the check. Use `--print` for review. Prose, clock notes, and standalone extension drills are excluded.
2. [abi.mjs](abi.mjs), Rust, and SDK tests share [abi.lock](abi.lock). [contract.mjs](contract.mjs) with `--genesis --check` compares five SDK headers. Omitting `--check` writes generated files. Relative `CARGO_TARGET_DIR` paths resolve from `vara/`.
3. Run `npm run check:foundations` for the combined build and [artifact check](check-foundations.mjs). It compares the lock's SHA-256 and each Wasm size and BLAKE2b-256 digest against [foundations.json](foundations.json). Investigate source, compiler, optimizer, and build settings before approving a new snapshot. Review the lock, SDK, and manifest together and retain reproducible inputs.

[Vara](../README.md) · [Contributor instructions](../../AGENTS.md)
