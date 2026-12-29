# Vara program catalog

[ABI 42](../scripts/foundation-contracts-v42-positions.json) uses the [shared reveal and stock limits](shared/continent.rs). World seals immutable geography and priority evidence. Land fetches facts by signed coordinate and keeps separate title and balance overrides. Land decides first purchase and harvest using title and execution height. Run the World and Land library tests independently and compare their headers with `npm run check:foundations` in vara.

[Beacon](beacon/README.md) verifies quicknet signatures independently of the foundation role table. Its address is pinned by World code.

[Blockchain](../../README.md) · [Contract domains](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/contract-domains.md) · [Long-term interfaces](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/foundations.md)

The active Vara implementation consists of **eleven independent foundation programs**, on-demand [partition programs](partition/README.md) created by World or Land, and a **shared source-only primitive layer**. All eleven active programs derive each other's addresses deterministically from a common creation `Spec` (including genesis `Timing` bounds and 1–9 signed center coordinates) in [shared/manifest.rs](shared/manifest.rs) with no shared global storage and no admin address-wiring step.

- **Default static game (7 programs)**: `WorldRegistry`, `Environment`, `Catalog`, `Resident`, `World`, `Land`, and `Message`.
- **Optional governance, treasury, and business extensions (+4 programs)**: `Governance`, `VotingBond`, `Workshop`, and `Treasury`.

Run `npm run check:foundations` from `blockchain/` to run Rust unit tests, build the eleven foundation Wasm artifacts and the storage program, and verify [contract headers and code IDs](../scripts/foundation-contracts-v42-positions.json).

## Active foundation programs (slots 0–10)

| Slot | Program | Scope | Responsibility |
| --- | --- | --- | --- |
| `0` | [WorldRegistry](world-registry/README.md) | Required | Genesis directory, activation clock grant, and governance admission relay |
| `1` | [Environment](environment/README.md) | Required | Read-only world clock, sky, seasons, and weather calculations |
| `2` | [Catalog](catalog/README.md) | Required | Append-only type editions and authorized publisher identities |
| `3` | [Resident](resident/README.md) | Required | Birth coordination, permanent identity, wallet handover, and single-action authorization hub |
| `4` | [World](world/README.md) | Required | Coordinate grid (unrestricted expansion within continent cap), Surface 7 terrain reveal, original stocks, movement, exploration rounds, and presence |
| `5` | [Land](land/README.md) | Required | Parcel titles, remaining stocks, inventory, gathering, preparation, purchases, and manufacturing orders |
| `6` | [Message](message/README.md) | Game optional | Local plot conversation ledger with governable cooldown/proof windows |
| `7` | [Governance](governance/README.md) | Charter optional | Optional genesis-bound charter for proposals, dual review, voting, L2 rule updates, treasury burns, and office rotation |
| `8` | [VotingBond](voting-bond/README.md) | Charter optional | Genesis-configured voting deposit custody with no admin or slashing |
| `9` | [Workshop](workshop/README.md) | Extension optional | Authorized manufacturing output ledger and L3 succession reference |
| `10` | [Treasury](treasury/README.md) | Extension optional | Official treasury vault receiving L2 splits and external deposits, with hybrid burn (governance lock, immediate finance confirm, auto expiry, window cancel) |

## Supporting directories

- [shared/](shared/README.md) — Source-level primitives (`manifest.rs`, `calls.rs`, `action.rs`, `funds.rs`, `obligation.rs`, `coordinates.rs`, `solar.rs`, etc.) included by active programs via `#[path]`.
- [legacy/](legacy/README.md) — Archived pre-split contracts (`world-registry-v26/`, `genesis/`, `birth/`, `extension/`, `passport/`, `gather/`, and `binding.rs`) kept strictly for historical reference and legacy ABI checks.

## Isolated protocol tests

[Resident](resident/README.md) and [World](world/README.md) retain a `--features rehearsal` build for isolated cross-program obligation and repayment tests using [shared/obligation.rs](shared/obligation.rs) and [shared/permits.rs](shared/permits.rs). Rehearsal builds are mutually exclusive with game services and cannot be deployed as a persistent world.

<a name="创世规则分级"></a>

## Genesis rule levels

Apply the [change policy](../../README.md#rule-change-policy) per on-chain rule:

| Level | Enforced boundary | Active implementation |
| --- | --- | --- |
| **L0 · Fixed** | Genesis origin, deterministic 11-slot bindings, genesis `Timing` floor, permanent coordinates, finite resource caps, and fund conservation have no wallet override. | [shared/manifest.rs](shared/manifest.rs), [shared/funds.rs](shared/funds.rs), [World](world/README.md) |
| **L1 · Append only** | Authorized catalog editions, birth records, issuance history, and effective rule logs persist; transfers only update control. | [Catalog](catalog/README.md), [Resident](resident/README.md), [shared/rules.rs](shared/rules.rs) |
| **L2 · Bounded** | Governance may adjust all public prices (explore, buy, birth, transfer, travel base), 0–100% burn/treasury splits, business windows and [survey, purchase and travel limits](shared/limits.rs) within notice periods. Accepted orders keep original terms. | [Governance](governance/README.md), [Treasury](treasury/README.md), [shared/rules.rs](shared/rules.rs) |
| **L3 · Succession** | One-way freeze, reconciliation, irreversible seal, and successor activation while preserving history and balances. | [WorldRegistry](world-registry/README.md), [Workshop](workshop/README.md) |
| **L4 · Business** | External programs require explicit capability grants and cannot mutate foundational identity, land, or balances directly. | [WorldRegistry](world-registry/README.md), [Land](land/README.md), [Workshop](workshop/README.md) |

## Historical ABI reference

Historical v13–v26 combined-program ABIs are documented under `docs/development/blockchain/vara/vara-v*-abi.md` and checked by `npm run check:docs`. See [legacy/](legacy/README.md) for the archived sources.

The ABI 33 build changes [Resident](resident/README.md), [Land](land/README.md) and [World](world/README.md) together. They use [shared journal code](shared/README.md) and a new World receiver. [Build and deployment checks](../scripts/README.md#activity-test-world) keep the existing ABI 32 binding separate.

The [ABI 37 build](../scripts/foundation-contracts-v37.json) changes [World](world/README.md) and [Environment](environment/README.md) to Grid 2 and pins the matching [verifier](beacon/README.md). Do not reuse a deployment from another grid.
