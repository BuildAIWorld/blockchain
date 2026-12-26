# Vara integration

[Blockchain](../README.md) · [Contract catalog](contracts/README.md) · [SDK](sdk/README.md) · [Contributor instructions](../AGENTS.md)

The programs own authoritative state. The SDK submits transactions and reads finalized results. [Node tools](node/README.md) manage the local chain, [scripts](scripts/README.md) build and deploy programs, and [tests](test/README.md) check adapter behavior. Keep offline planning separate from consensus checks.

<a name="构建与接口检查"></a>

## Build and interface checks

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

With the offline Rust toolchain and Gear installed, run `npm run foundation:dev` using the local DEV node. This command can create a project proxy and send development transactions. It verifies eleven code IDs and headers, then selects only WorldRegistry, Environment, Catalog, Resident, World, Land and Message for deployment. New worlds have no charter or Council pin. Governance, VotingBond, Workshop and Treasury are available in the [isolated Council rehearsal](scripts/README.md#council-management-rehearsal). For existing public pins, `npm run foundation:browser` rebuilds legacy local diagnostics only. Start the persistent local node with `npm run node`.

The [browser verification](scripts/README.md#foundation-clients) checks Web and checks chartered Council actions separately. Current game-only worlds can be inspected without signing in Council. Neither public deployment nor historical state import is supported.

Deployment and ABI 29 use the seven game roles, surface 4 and schema 1. Use the [public package](sdk/PUBLIC.md) and a verified pin for each browser build. The [survey and purchase checks](scripts/README.md#survey-and-purchase-checks) use an isolated world for signed workloads.

## Independent contract verification

Run `npm run check:foundations` to compare the eleven programs to the reviewed contract baseline. See [deployment verification](scripts/README.md#contract-release) for isolated local checks. The contract revision and the browser SDK may differ until the SDK has been released.
