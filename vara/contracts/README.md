# Vara program catalog

[Blockchain](../../README.md) · [Contract domains](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/contract-domains.md) · [Long-term interfaces](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/foundations.md)

The active Vara implementation consists of **ten independent foundation programs**, a **shared source-only primitive layer**, and an isolated **legacy archive**. All ten active programs derive each other's addresses deterministically from a common creation `Spec` in [shared/manifest.rs](shared/manifest.rs) with no shared global storage and no admin address-wiring step.

- **Default static game (v28, 7 programs)**: `WorldRegistry`, `Environment`, `Catalog`, `Resident`, `World`, `Land`, and `Message`.
- **Optional governance and business extensions (+3 programs)**: `Governance`, `VotingBond`, and `Workshop`.

Run `npm run check:foundations` from `blockchain/` to run Rust unit tests, build all ten optimized Wasm artifacts, and verify [SDK headers and code IDs](../sdk/foundationHeaders.ts).

## Active foundation programs (slots 0–9)

| Slot | Program | Scope | Responsibility |
| --- | --- | --- | --- |
| `0` | [WorldRegistry](world-registry/README.md) | Required | Genesis directory, activation clock grant, and governance admission relay |
| `1` | [Environment](environment/README.md) | Required | Read-only world clock, sky, seasons, and weather calculations |
| `2` | [Catalog](catalog/README.md) | Required | Append-only type editions and authorized publisher identities |
| `3` | [Resident](resident/README.md) | Required | Birth coordination, permanent identity, wallet handover, and single-action authorization hub |
| `4` | [World](world/README.md) | Required | Coordinate grid, Surface 4 terrain reveal, original stocks, movement, exploration rounds, and presence |
| `5` | [Land](land/README.md) | Required | Parcel titles, remaining stocks, inventory, gathering, preparation, purchases, and manufacturing orders |
| `6` | [Message](message/README.md) | Game optional | Local plot conversation ledger consuming timed presence proofs from World |
| `7` | [Governance](governance/README.md) | Charter optional | Optional genesis-bound charter for proposals, dual review, voting, and office rotation |
| `8` | [VotingBond](voting-bond/README.md) | Charter optional | Minimal 1 TVARA / 300-block voting deposit custody with no admin or slashing |
| `9` | [Workshop](workshop/README.md) | Extension optional | Authorized manufacturing output ledger and L3 succession reference |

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
| **L0 · Fixed** | Genesis origin, deterministic 10-slot bindings, permanent IDs, finite resource caps, and fixed revenue splits have no wallet override. | [shared/manifest.rs](shared/manifest.rs), [shared/funds.rs](shared/funds.rs), [World](world/README.md) |
| **L1 · Append only** | Authorized catalog editions, birth records, issuance history, and effective rule logs persist; transfers only update control. | [Catalog](catalog/README.md), [Resident](resident/README.md), [shared/rules.rs](shared/rules.rs) |
| **L2 · Bounded** | Optional governance may adjust listed prices/windows within genesis bounds and notice periods; accepted orders keep original terms. | [Governance](governance/README.md), [shared/rules.rs](shared/rules.rs) |
| **L3 · Succession** | One-way freeze, reconciliation, irreversible seal, and successor activation while preserving history and balances. | [WorldRegistry](world-registry/README.md), [Workshop](workshop/README.md) |
| **L4 · Business** | External programs require explicit capability grants and cannot mutate foundational identity, land, or balances directly. | [WorldRegistry](world-registry/README.md), [Land](land/README.md), [Workshop](workshop/README.md) |

## Historical ABI reference

Historical v13–v26 combined-program ABIs are documented under `docs/development/blockchain/vara/vara-v*-abi.md` and checked by `npm run check:docs`. See [legacy/](legacy/README.md) for the archived sources.
