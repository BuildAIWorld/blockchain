# Vara program catalog

[Blockchain](../../README.md) · [Contract domains](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/contract-domains.md) · [Long-term interfaces](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/foundations.md)

The independent game programs use a common creation commitment. No passport is required. Native proxies control project funds. For isolated local checks see [Vara tooling](../scripts/README.md#foundation-checks). The pre-split Genesis and Birth are reference sources only.

The v28 game uses [World](world/README.md) for revealed surfaces, samples and authenticated arrivals, and [Land](land/README.md) for title and settlement. The historical Genesis sampler is outside this deployment.

## Isolated protocol tests

[Resident](resident/README.md) and [World](world/README.md) exercise scoped obligations with [shared message types](obligation.rs) and [limited permits](permits.rs). Their rehearsal builds are isolated from the default world. Run the tests described in the respective program guides.

## Program roles

- Registry binds World, Resident, Environment, Catalog and Land. Payment and order receipts remain with the owning program.
- [Message](message/README.md) consumes presence from World. [Workshop](workshop/README.md) handles manufacturing and output. [VotingBond](voting-bond/README.md) holds voting deposits.
- [Extension](extension/README.md) is a protocol rehearsal. Passport and Gather support historical country-map regressions only.

## Interface history

| Version | Boundary |
| --- | --- |
| [v26](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v26-abi.md) | Extends charter and office handovers in the registry. Treasury authority remains native. The main ledger enforces player acceptance. No project asset reset. |
| [v25](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v25-abi.md) | Separates [voting bonds](voting-bond/README.md), [dual approval](world-registry/README.md), [workshop outputs](workshop/README.md), and the [ledger](genesis/README.md). The charter excludes both the fixed genesis list and legacy rehearsal roles. Existing worlds cannot retrofit a charter. |
| [v23](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v23-abi.md) | Mobility and exploration are two services in one ledger. L0 protects position, arrival and value conservation. L1 adds journeys. L2 bounds exploration settings. L3 must preserve history. L4 cannot move or reveal for the player. |
| [v22](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v22-abi.md) | Adds read-only environment queries. Changes to [solar.rs](solar.rs) require regressions for both registry and ledger plus the historical daylight vectors. |
| [v21](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v21-abi.md) | [Isolated extension exercise](extension/README.md). L0 fixes sources, IDs, caps and conservation. L1 preserves decisions, issuance, revocation and exits. L2 tests two sources approving one operation. L4 issuers must follow the recipe. No L3 authority. |
| [v13](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v13-abi.md) through [v16](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v16-abi.md) | v13 records constructors, queries, and writes for three programs. [v14 additions](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v14-abi.md), [v15 identity](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v15-abi.md), and v16 time preserve older call headers. Check them in the build and retain historical snapshots. |

<a name="创世规则分级"></a>

## Genesis rule levels

Apply the [change policy](../../README.md#rule-change-policy) per rule. For each addition, record who may act, how unauthorized calls fail, and which regression covers it. These boundaries describe new DEV v23 worlds and isolated exercises. Earlier deployments keep their programs.

| Level | Enforced boundary | Evidence and limits |
| --- | --- | --- |
| L0 · Fixed | Origin, initial ledger and birth entry, IDs, resource budgets, and revenue split have no wallet override. | [Registry](world-registry/src/legacy.rs), [bindings](binding.rs), and [funds](genesis/README.md#assets-and-funds). Cross-generation inheritance remains unverified. |
| L1 · Append only | Authorized catalog IDs, publication and birth records, and effective rule history persist. Transfers update control. | [Residents](genesis/src/resident/residents.rs) and [rules](genesis/src/protocol/rules.rs). Order, payment, and title state still evolve. |
| L2 · Bounded | Rehearsals can grant and revoke publishing or change approved prices and periods. Accepted terms survive. Emergency pauses expire. | [Order snapshots](genesis/README.md#rules-and-order-snapshots). Standard builds configure no governance or emergency account. No production vote is active. |
| L3 · Succession | Freeze, reconcile, seal, and grant authority in one direction. Prefer retaining the ledger. | [Registry](world-registry/README.md) activates global generation one only. The [archive exercise](genesis/src/protocol/lifecycle.rs) cannot grant a successor. |
| L4 · Business | External programs such as cities, passports, animals, buildings, and vehicles require explicit capabilities. | [Workshop](workshop/README.md) exercises use dedicated DEV instances. The legacy passport has no writes to the new ledger. |

### Business grants

In [v20](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v20-abi.md), item IDs and inventory conservation are L0. Issuance and revoked grants are L1. Isolated L2 governance may specify an issuer, published type, fixed recipe, and grant cap without rewriting existing items. L4 cannot acquire resident control, land, or unrelated issuance rights. Standard v20 has a fixed genesis list without a workshop grant. [v25 governance](world-registry/src/governance.rs) checks technical and world authority separately in isolated charter instances.

### Original surfaces and weather

[v19](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v19-abi.md) fixes L0 coordinates and logical partitions. The ledger generates each revealed surface once. Timber and ore have separate finite budgets. Construction, production, and weather cannot replace the original. Physical sharding and hidden geology inputs remain unavailable.

[v22 cover](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v22-abi.md) uses the L0 grid and clock with fixed calculations per model version. Queries create no titles or resources. No build permits manual weather changes. The DEV seed is public and L4 economic settlement is disabled.

### Orientation and clock

[Coordinates](coordinates.rs) are shared. [WorldSky](world-registry/src/sky.rs) fixes L0 orientation, equator crossing, epoch, and day and year periods. In [v18](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v18-clock.md), one game day spans 560 blocks (about 28 minutes), with the same acceleration for seasons. No clock reset or regional override exists after authorization. Queries cannot change wages, fees, deadlines, or resources. Run `npm run registry:test -w @myaiworld/vara` on local DEV.

### Resident identity

[v15](genesis/src/resident/identity.rs) fixes the world, class, issuance domain, and permanent ID at L0. Birth and acceptance history are L1. Only handover changes control. Each proof is bound to its version, verifier, challenge, and validity window and can be consumed once. Project and emergency wallets cannot reset ownership. Run `npm run identity:test -w @myaiworld/vara` on local DEV.

<a name="当前目录限制"></a>

### Catalog limits

The [v14 catalog](genesis/src/catalog.rs) starts with [24 models](identity_fee.rs). Standard builds have no governance publisher grant. Rehearsals append character IDs in class 1, register asset digests, or allocate catalogs from class 10. `Born` accepts only unchanged original editions. `BornEdition` confirms an explicit version. Catalog rights confer no issuance rights and do not change [object queries](genesis/src/protocol/mod.rs), physics, or inventory. [Terrain mappings and passport issuance](genesis/tests/p4/catalog.rs) are offline fixtures only.

## Legacy country and passport programs

The root passport package and [gathering](gather/src/lib.rs) remain for reference. The former country Land source is available in Git. The following terms apply **only to the legacy local deployment**.

[Local guide](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara.md) · [Rust](src/lib.rs) · [SCALE codec](../sdk/registry.ts) · [Chain regression](../scripts/passport.mjs)

On Gear 2.2.1, the Rust/Sails 2 constructor initializes two countries once. Alice deploys. Bob and Charlie represent Aurora and Solara treasuries, and Dave represents operations. Use these public accounts only on local DEV.

| Call | Result |
| --- | --- |
| `Country(country)` | Name, currency code, two recipients, price, and treasury share. Aurora is 0 and Solara is 1. |
| `Buy(country, name, avatar, bio)` | Issue to the sender for 10 TVARA, paying 8 to the treasury and 2 to operations. Rejection returns serial 0 and refunds attached value. Network fees are separate. |
| `Passport(country, owner)` | Country serial, issue timestamp in milliseconds, name, avatar ID, and message |
| `OwnerOf(country, serial)` | Registered owner. No transfer, edit, or destruction entry exists. |

Identity includes network, program, country, and serial. Records are public per country. These nontransferable credentials have no generic wallet NFT integration. Names require 1–32 Unicode characters without surrounding whitespace. Messages allow 0–160 characters. Both reject control characters. Avatar IDs are u8 (0–255), independent of art and UI choices.

The [SDK](../sdk/passportCodes.ts) derives the passport fingerprint using BLAKE2b-256 over UTF-8 `MyAIWorld/Passport/v1`, the 32-byte genesis hash and 32-byte program address, country u8, and little-endian country serial u32, in order. This reproducible value is independent of artwork and is not stored separately. Check ownership with `OwnerOf`. Show an issuance transaction hash only for a unique match on account, program, value, and purchase payload in the finalized issue block.

From the blockchain root, `npm run contract -w @myaiworld/vara` runs Rust tests, builds Wasm, and exports SDK headers from [Sails metadata](examples/headers.rs). The original parent calls this `npm run vara:contract`. Deployment derives the address from bytecode and a fixed salt and checks recipients before updating [DEV addresses](../sdk/deployment.ts). Identical builds reuse programs. The first DEV issuer and its land and gathering bindings take precedence if present. Changed bytecode yields a new address without migrating old records.

Only `legacyIssuer` limits avatar codes to 0–3. For a new code or message starting with `@maw/1/`, the SDK writes avatar 3 and prepends the ten characters `@maw/1/xx:`, where xx is two lowercase hex digits. Decode one layer only and preserve pre-activation messages. The UI reserves ten characters. New contracts store full codes and verbatim messages.

No national tokens have been issued. [Land](land/README.md) accepts only the world delivery and permanent resident identities. The archived country-map program is available from Git.

## Separate foundation programs

[WorldRegistry](world-registry/src/directory.rs), [Environment](environment/README.md), [Catalog](catalog/README.md) and [World](world/README.md) share the [genesis commitment and first grant](manifest.rs). The [registry library](world-registry/src/lib.rs) and deployment use the same Directory and Admission implementation. The [header exporter](headers.rs) is build-only. World and Environment use the same [integer interpolation](field.rs), [coordinates](coordinates.rs) and [orbital functions](solar.rs) as applicable. No global storage is shared. [Isolated checks](../scripts/README.md#foundation-checks) do not change the active game.

[Resident](resident/README.md) binds creation, identity and control. [World](world/README.md) verifies and commits locations. [Message](message/README.md) records a conversation after a timed proof. [calls.rs](calls.rs) verifies reply framing, [action.rs](action.rs) handles one-use requests, and [funds.rs](funds.rs) keeps payments local to each owner. [store.rs](store.rs) indexes paged [records](log.rs) by key. [rules.rs](rules.rs) and [lifecycle.rs](lifecycle.rs) apply prices, deadlines and stop conditions. Run the foundation build from vara for optimized Wasm, interface checks and unit tests.

[Governance](governance/README.md) binds the optional charter and originates fixed decisions. [VotingBond](voting-bond/README.md) alone holds deposits. [Registry admission](world-registry/src/permissions.rs) authenticates the governance program and relays a fixed Catalog edition and Land issuer. [Workshop](workshop/README.md) verifies its own production history before sealing.

## Isolated cost measurements

The ordinary build checks every controlled action with Resident. [Sample locks](sample_lock.rs) and the combined World profile exist only for disposable comparisons. The deployment tool refuses measurement binaries for persistent worlds. See [the runner](../scripts/README.md#isolated-cost-comparisons).
