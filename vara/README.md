# Vara integration

[Blockchain](../README.md) · [Contract catalog](contracts/README.md) · [SDK](sdk/README.md) · [Contributor instructions](../AGENTS.md)

The programs own authoritative state. The SDK submits transactions and reads finalized results. [Node tools](node/README.md) manage the local chain, [scripts](scripts/README.md) build and deploy programs, and [tests](test/README.md) check adapter behavior. Keep offline planning separate from consensus checks.

<a name="构建与接口检查"></a>

## Build and interface checks

The [persistent solo release CLI](scripts/README.md#contract-release) uses a dedicated local signer on the existing DEV only. Keep its signing file and release journal out of Git.

For the current DEV world use the [local foundation clients](#local-foundation-clients). Web and Council share the same world commitment. The earlier [Council DEV tools](scripts/README.md#council-dev) used a separate chain.

From `vara/`, with dependencies installed, use Node.js 24.18.0, Rust 1.100.1, target `wasm32v1-none`, and Binaryen 132.0.0. Offline builds require a populated Cargo cache.

```sh
npm run check:docs
CARGO_NET_OFFLINE=true npm run check:foundations
```

The first check compares against the sibling docs repository. To specify another checkout, run `npm run check:docs -- /path/to/docs/development/blockchain/vara`. The second runs Rust regressions, builds ten programs, and verifies [SDK selectors, routes and candidate digests](sdk/foundationHeaders.ts) using only this repository and the toolchain. Neither command rewrites the SDK, starts a node, signs, or deploys. See [candidate review](scripts/README.md#interface-and-build-verification).

## World versions

The [separate programs](contracts/README.md#separate-foundation-programs) are built together by `npm run check:foundations`. Run `npm run foundation:game` and `npm run foundation:council` separately from `vara/` for temporary seven-program and ten-program chains. Use [local foundation clients](#local-foundation-clients) for a persistent DEV deployment.

### Historical deployments

The v23–v26 descriptions and the two exercise sections below apply to the archived checkout at `6852d7b`. They do not supply addresses or fallbacks for the current clients.

Standard worlds use [v23 mobility and arrival](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v23-abi.md) with [v22 climate](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v22-abi.md). The [climate SDK](sdk/climate.ts) reads the same finalized snapshot as registry and surface queries. Standard deployment reuses a v23 instance only when its build and bindings match.

[v25](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v25-abi.md) updates registry construction, Trade, workshop, and bond interfaces. The ordinary world has no charter. [v26](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v26-abi.md) exercises office transitions in new isolated worlds. These tests leave the web deployment unchanged. Production treasury controls are inactive.

## Local DEV exercises

Use public development identities only. Run exercises **serially** because they share signers. After building the required programs, run `node scripts/genesis.mjs --smoke --solo` from `vara/` to test a single founding signer and office rotation. An empty committee cannot enter G2. See [native authorization tests](scripts/README.md#native-authorization-tests).

Run these npm scripts from the **blockchain root**, using a local DEV node where required. They create separate test instances.

| Command | Scope |
| --- | --- |
| `npm run registry:test -w @myaiworld/vara` | Random-salt v23 instance, [partitions, surfaces and resources](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v19-abi.md), [block clock, daylight and seasons](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v18-clock.md) |
| `npm run catalog:test -w @myaiworld/vara` | Publisher authority, new character editions, birth refunds |
| `npm run identity:test -w @myaiworld/vara` | [Resident control](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v15-abi.md), transfers, invalidated proofs |
| `npm run extension:test -w @myaiworld/vara` | [Resources, instances and approvals](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v21-abi.md) with two DEV signers |
| `npm run workshop:test -w @myaiworld/vara` | [Workshop admission and inventory](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v20-abi.md). Workshop and estate exercises use different builds and code digests. |
| `npm run governance:test -w @myaiworld/vara` | Isolated charter and succession tests |

Apply the [change policy](../README.md#rule-change-policy) to each [enforced rule](contracts/README.md#genesis-rule-levels). SDKs, scripts, tests, and node tools have no on-chain change level.

## Optional neighborhood ledger

The standalone client connects to Gear through [the SDK](sdk/README.md#direct-game). The optional social profile supplies district and presence reads for a new world. [Message](contracts/message/README.md) is an independently deployed conversation program with a separate code ID and state. The standard release and the v26 ABI remain independent. See [build and deployment checks](scripts/README.md#static-game).

## Local foundation clients

Use one existing loopback DEV on 9944 for all clients. The [public SDK](sdk/PUBLIC.md) version 8.0.0 binds Web and Council to [ABI 42 solo](scripts/game-dev-v42-solo.json). The 7.0.0 package retains ABI 38. Council requires the verified charter, a [selected account](sdk/PUBLIC.md#council-account-selection) and appropriate authority for management. See [browser verification](scripts/README.md#foundation-clients) and [package verification](scripts/README.md#public-sdk). Do not run historical temporary-node exercises on this chain. Contract redeployment, state migration and resetting the chain are separate operations.

## Independent contract verification

Run `npm run check:foundations` to compare the eleven programs to the reviewed [ABI 42 build](scripts/foundation-contracts-v42-positions.json), [partition code](contracts/partition/README.md) and [verifier](contracts/beacon/README.md). SDK 8.0.0 uses [ABI 42](scripts/game-dev-v42-solo.json). SDK 7.0.0 uses [ABI 38](scripts/game-dev-v38-solo.json). Older worlds require their original SDK. See [deployment verification](scripts/README.md#contract-release) for current constraints. The contract revision and the browser SDK may differ until the SDK has been released.

[Activity test world](scripts/README.md#activity-test-world) uses ABI 33 on a separate manifest. Its World accepts successful Resident and Land actions for terrain draws. Only the ABI 32 baseline checkout can build the old deployment byte for byte. The test scripts never select a public SDK environment.
