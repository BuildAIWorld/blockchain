# My AI World · Blockchain

[Vara programs](vara/contracts/README.md) · [SDK](vara/sdk/README.md) · [Change policy](#rule-change-policy) · [CI](.github/workflows/ci.yml) · [License](#license)

My AI World models each blockchain network as a continent. This repository implements the rules that turn player actions into durable records of identity, land, resources, and payments. **Vara** is the current implementation, with Rust and Sails programs, a TypeScript SDK, and local Gear tooling.

> **Development networks only.** The [local foundation clients](vara/README.md#local-foundation-clients) share eleven programs on the existing DEV node on 9944. Council reads the verified charter and checks current roles before signing. The [v23 and v26 snapshots](vara/scripts/foundations.json) are historical references.

The [ABI 44 DEV world](vara/scripts/game-dev-v44-solo.json) uses delayed World messages, native sampling and per-cell resource generation. The [10.0.0 SDK](vara/sdk/PUBLIC.md) reads confirmed totals at the same finalized block.

The published [ABI 43 deployment](vara/scripts/game-dev-v43-solo.json) uses two runtime samples and in-game events with the 9.0.0 SDK. Version 8.0.0 stays bound to ABI 42. Version 7.0.0 keeps its ABI 38 binding.

## Quick start

Use Node.js 24, npm, Git, and SSH access to this repository. These checks need no wallet, running node, or other checkout.

```sh
git clone git@github.com:BuildAIWorld/blockchain.git
cd blockchain
npm ci
npm test
```

This compiles the SDK and runs the [offline tests](vara/test/README.md). For additional verification, choose the check that matches your change.

| Check | Command from the repository root | Requirements |
| --- | --- | --- |
| SDK compilation | `npm run build` | Locked Node.js dependencies |
| Interface snapshots | `npm run check:docs` | A local sibling `docs` checkout. For a custom location, append `-- /absolute/path/to/docs/development/blockchain/vara`. |
| Rust and Wasm | `npm run check:foundations` | [Vara toolchain](vara/README.md#build-and-interface-checks) and Cargo dependencies. Checks eleven program artifacts and generated headers. |

## Repository map

| Area | Responsibility |
| --- | --- |
| [World registry](vara/contracts/world-registry/README.md) | Creation commitment, program bindings and admission |
| [World](vara/contracts/world/README.md) and [Environment](vara/contracts/environment/README.md) | Map, movement and exploration in World. Time, seasons and weather in Environment |
| [Resident](vara/contracts/resident/README.md) and [Catalog](vara/contracts/catalog/README.md) | Birth, control and transfers in Resident. Versioned definitions in Catalog |
| [Land](vara/contracts/land/README.md) | Titles, resource balances, gathering, development and manufacturing orders |
| [Message](vara/contracts/message/README.md) and [Workshop](vara/contracts/workshop/README.md) | Local conversation and production in separate programs |
| [Governance](vara/contracts/governance/README.md) and [VotingBond](vara/contracts/voting-bond/README.md) | Charter decisions and offices in Governance. Deposit custody in VotingBond |
| [Shared primitives](vara/contracts/shared/README.md) and [Legacy archive](vara/contracts/legacy/README.md) | Source-level shared contract primitives (`shared/`) and archived pre-split contracts (`legacy/`) |
| [SDK](vara/sdk/README.md) | Wallet integration, SCALE encoding, finalized reads, and receipts |
| [Node tools](vara/node/README.md) and [scripts](vara/scripts/README.md) | Local networks, program builds, deployment, regression checks, and native treasury operations |

Web and Council independently pin the [published Vara SDK](vara/sdk/PUBLIC.md) and use its game and council entry points. The node entry supports status and identity checks. World Node uses the registry package. The networks entry supplies build metadata. [Shared packages](https://github.com/BuildAIWorld/packages) encode data and compute routes and estimates offline. The ledger verifies the submitted route against the actual starting position, each step, the applicable price, and attached funds.

<a name="发布与兼容边界"></a>

## Release and compatibility

A DEV rebuild may change layouts, retire obsolete constructors, and create a new world origin. Historical test records are evidence only and cannot be redeemed in a new world. Label rehearsal builds explicitly.

When the project confirms a continent's first mainnet release, record its network and genesis hash, activation height and date, world origin, program addresses and code digests, ABI and state versions, and authority manifest here. From that baseline, upgrades must preserve identities, rights, balances, open orders, and interpretable history. Follow the genesis mandate, pause affected writes where necessary, reconcile, transfer authority in one direction, and verify replay. Never replace a production upgrade with a reset.

## World and project governance

[Contract domains](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/contract-domains.md) separate world rules from project administration. Native treasury controls, office mandates, and resident property each require their own authorization. This is a service boundary within the chain implementation. The Council interface grants no additional authority.

<a name="智能合约设计原则"></a>

## Contract design principles

Assign each fact a single authoritative writer for a given scope and time. Group records that must commit atomically while keeping their permissions distinct. Decide where a change belongs by asking what must survive when an operator changes or a business closes.

| Layer | Owns | Example |
| --- | --- | --- |
| World foundations | Origin, registration, physics, identity, land, conservation, and governance limits | The land ledger checks occupancy. Inventory checks material consumption. |
| Entity | Shared identifiers, ownership, lifecycle, and state transitions | A building can remain standing after a hospital closes. |
| Business | Activity-specific qualifications, orders, and settlement | A hospital uses an authorized building and remains responsible for unsettled orders. |

Countries, cities, and companies may hold assets under their own representation rules. A new country normally needs an instance of the country model. Examples below describe design choices, not deployed services.

<a name="何时新增合约"></a>

### Choosing an extension

- **Artwork** — Record a new version and digest. A texture cannot change collision, access, yield, or birth eligibility.
- **Type** — Add a house, hospital, or government building to a common building catalog if the same footprint, ownership, materials, and durability rules apply. Repurposing a building requires checks on use, land rights, and materials.
- **Instance** — Issue one building, animal, or passport after checking eligibility, provenance, limits, and uniqueness.
- **Entity program** — Introduce a new lifecycle with a new scope. For example, capture can reduce a regional population and create an individually owned animal. Milk and wool remain fungible inventory. Cosmetic movement may run off chain. Capture and yield need verifiable evidence.
- **Business program** — Add services such as treatment or lending when they introduce independent obligations. An operator does not acquire the premises by running the business.
- **Successor** — Apply L3 to any replacement of an existing asset writer, even if its name, category, or address changes.

### Admission after genesis

Deployment creates an address. Authority comes from a capability reserved at genesis and enforced by the ledger. Without a resident DAO, the fixed list applies unless genesis explicitly authorizes a limited founder or committee mandate. A client update cannot add missing powers.

1. Check the reserved scope, activation conditions, and interface. Route changes to existing writers through succession.
2. Bind candidate code and interface versions, world, category, issuer, recipe, quotas, capabilities, and exit plan. Where the charter enables dual approval, technical and world authorities approve the same candidate independently. Observe the required notice and activation heights. Emergency authority permits only time-limited pauses on new transactions.
3. The registry checks origin and binding. The ledger rechecks permissions in acceptance order. Reads, publishing, inventory consumption, issuance, and title changes require separate grants.
4. Revocation stops new commitments and unsettled consumption. Release unused reservations and preserve settled rights. If a delivery receipt was lost, retry the original delivery without a second debit or refund.

Review permanent IDs, asset flows, failure recovery, revocation, and compatibility. Test excess issuance, stale controllers, replay, and unauthorized operations. See the [workshop exercise](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v20-abi.md) and [long-term interfaces](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/foundations.md). Production governance is not active.

<a name="规则变更分级"></a>

## Rule change policy

Classify individual on-chain rules by what can change after genesis. A program may enforce several levels. State the intended level, implementation status, rejection path, and regression evidence for each rule.

| Level | Permitted change | Invariant to verify |
| --- | --- | --- |
| **L0 · Fixed** | No mutation path, including through a successor | Origin, permanent IDs, single writer, finite resource caps, and fixed revenue splits survive governance changes. |
| **L1 · Append only** | Authorized additions to birth records, type IDs, artwork digests, issuance history, and published rules | Existing entries survive. Replay creates no duplicate rights. |
| **L2 · Bounded governance** | Only listed prices and deadlines within genesis bounds, steps, notice periods, and activation heights | Accepted orders keep their original terms. |
| **L3 · Restricted succession** | Transfer a defined module, scope, capability, and generation, preferably retaining the ledger | At most one active writer. Preserve outstanding orders, totals, and rights. |
| **L4 · Extensions** | Admit a new business through a reserved interface with explicit capabilities | The new program cannot expand its own authority or edit foundational records directly. |

Off-chain software has no on-chain change level. This includes SDKs, deployment tools, Protocol, Game Core, browsers, servers, and personal nodes. Review and version them through normal repository processes. Changing local encoding or inventory cannot change which IDs or balances a contract accepts. See the [Vara implementation matrix](vara/contracts/README.md#genesis-rule-levels).

<a name="基础合约扩展合约与业务状态"></a>

### Programs, catalogs, and ownership

Admitting a vehicle program, adding a vehicle model, manufacturing one vehicle, and transferring its title are four different operations. Admission grants only a business scope. Catalog additions preserve prior IDs. Manufacturing consumes verified inventory once. Transfer preserves the vehicle ID and provenance.

Track catalog size, issuance, and holdings separately. Adding a 25th character model creates no resident. A new passport cover issues no passport. An ore texture adds no reserve. L2 can adjust an approved policy limit within its bounds. A hard genesis cap stays fixed.

Store stable identifiers, versions, manifest digests, and essential ownership facts on chain. Centralized or distributed services can supply the media.

### Terrain and climate

Genesis fixes orientation, hemispheres, latitude mapping, the block clock, and the physical meaning of existing surfaces. Catalogs may grow while weather and cover vary over time. Snow cannot rewrite a birth record, and sea ice creates no land. Economic use requires explicit business rules. See the [environment design](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/climate.md).

## Contributing and safety

Assume players can replace their client and send messages directly. Contracts must independently verify source, value, eligibility, and authoritative state. Receiving services validate shared off-chain interactions. Changing a wallet controller preserves the original birth record. Neither repository access nor a generic administrator switch is a substitute for scoped succession.

Read [AGENTS.md](AGENTS.md) before changing a program. Keep local state in `vara/.local` and configuration in the repository's ignored `.env` or explicit environment variables. Never commit keys, recovery phrases, or node databases.

The [Vara workspace](vara/package.json) depends on the public npm package [@myaiworld/protocol@0.2.0](https://www.npmjs.com/package/@myaiworld/protocol/v/0.2.0). The [lockfile](package-lock.json) pins the registry URL and integrity hash. Use `npm ci` from this repository root; no bundled archive or sibling checkout is required.

## License

[GNU GPL v3.0 or later with the Classpath exception 2.0](LICENSE)

`SPDX-License-Identifier: GPL-3.0-or-later WITH Classpath-exception-2.0`

## Local ten-program build

The [Vara DEV client build](vara/README.md#local-foundation-clients) uses a fresh local commitment and its own public pins. It does not migrate balances or select historic addresses. Run `npm run check:foundations` to verify the eleven optimized artifacts and generated interfaces.
