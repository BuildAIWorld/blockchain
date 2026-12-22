# World Genesis · Wilderness ledger

**Vara DEV v23 · Ledger schema 17 · Birth entry schema 4**

[Program catalog](../README.md) · [Versioned interfaces](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-contracts.md) · [Local operations](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara.md) · [Source guide](src/README.md)

The game at `/vara` uses one program for land, travel, exploration rounds, payments, and inventory. A separate [birth entry](../birth/src/lib.rs) forwards signed registrations. No legacy country, passport, land, or gathering program is needed. Values below describe local DEV. Block heights are authoritative. Wall-clock estimates assume approximately three seconds per block.

## Code map

| Entry | Responsibility |
| --- | --- |
| [Cargo.toml](Cargo.toml), [Cargo.lock](Cargo.lock) | Build, Sails, and hashing dependencies |
| [lib.rs](src/lib.rs) | Constructor, service registration, timed self-messages and payment dispatch |
| [Wilderness](src/wilderness.rs) | Public ABI in deployment order. Each method delegates to one [domain handler](src/README.md) on the same Genesis instance. |
| [identity](src/resident/identity.rs), [residents](src/resident/residents.rs), [transfers](src/resident/transfers.rs) | Permanent identity, control proofs, birth validation and registration, and handovers |
| [execution](src/settlement/execution.rs) | Shared checks, business callback, receipt and payment accounting for Harvest, PrepareLand, Register, Expire and Buy |
| [climate](src/environment/climate.rs), [atlas](src/world/atlas.rs) | WorldClimate route 6 for atmosphere and visible cover. WorldAtlas route 9 for provenance, reveal maps, and original payment indexes for closed rounds |
| [map](src/map.rs), [grid](src/world/grid.rs), [exploration](src/world/exploration.rs) | Matrix, Plot, genesis constants, global IDs, initial boundaries, expansion, competition, and reveal |
| [mobility](src/world/mobility.rs), [frontier](src/world/frontier.rs) | Route validation, fares, positions, and connected survey targets |
| [title](src/land/title.rs), [resources](src/land/resources.rs), [inventory](src/land/inventory.rs), [development](src/land/development.rs) | First sale, gathering, inventory, and preparation |
| [receipts](src/settlement/receipts.rs), [tests](src/tests.rs) | Settlement records and regressions |
| [Header export](examples/headers.rs), [build](../../scripts/contract.mjs) | Generate [genesisHeaders.ts](../../sdk/genesisHeaders.ts) |
| [Deployment](../../scripts/genesis.mjs) | Create or reuse DEV instances and run isolated tests. Default deployment writes [genesisDeployment.ts](../../sdk/genesisDeployment.ts). |
| [SDK](../../sdk/genesis.ts) | SCALE inputs and outputs, finalized snapshots, and wallet operations. Test field order, types, and decoding after regenerating headers. |

## Protocol and compatibility

The current constructor supports fresh genesis only. Standard builds reject rehearsal authorities. Verify the network hash independently against the deployment node. The SDK stops on unknown versions, untrusted origins, or rule mismatches. Production governance takeover is disabled.

| Revision | Compatibility notes |
| --- | --- |
| [v25](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v25-abi.md) | Changes Trade headers and `InstallIssuer` arguments. The ledger rejects expired grants on acceptance. Lifecycle-only builds disable workshop writes and return empty queries. Standard and workshop builds use actual grants, orders, and inventory. |
| [v24](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v24-abi.md) | Adds WorldAtlas, terrain algorithm 3, and genesis admission. Map previews never move residents. Current builds use model catalog 2. |
| [v23](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v23-abi.md) | Standard deployment uses ledger schema 17. Birth creates a position. WorldMobility exposes `Position`, `Journey`, `QuoteRoute`, `Move`, `TravelManifest`, and `TravelTotals`. WorldExploration exposes `Register`, `MoveAndRegister`, `Exploration`, and `SurveyLimits`. |
| [v22](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v22-abi.md) | Added WorldClimate on ledger schema 14 and birth schema 4. |
| [v20](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v20-abi.md) | Added Trade and reservations without changing the surface or clock. The original standard version did not admit new issuers. Current rehearsal and workshop variants retain v20 module tags and service lists with schema 16. Standalone v21 is separate. |
| [v19](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v19-abi.md) and [v18](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v18-clock.md) | v19 added `SurfaceAt` on schema 13 with terrain algorithm 2. v18 retained v15 state versions and registry time. Both share [coordinate encoding](../coordinates.rs). |
| [v15](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v15-abi.md) through v13 | v15 introduced identity on ledger schema 12 and birth schema 4. [v14](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v14-abi.md) used resident schema 11, retained v13 services, and added character editions. v13 used resident schema 10. |
| Earlier deployments | v12, v11, v9, and v8 retain separate headers and schemas 9, 8, 6, and 5 respectively. v8 remains readable and writable but lacks control version checks. Never supply an invented default version. |

| Query | Result |
| --- | --- |
| `Manifest()` | Network genesis hash and original world program, schema, plot width in meters, initial side, capacity, coordinate and terrain versions, two resource budgets, model version and initial count |
| `Rules()` | Rule version, exploration, sale, birth, and handover prices, priority, round and transfer windows, batch and player limits |
| `ObjectId(kind, id)` | Network, origin, kind and local ID for an existing object, otherwise empty. Kinds 1 resident, 2 plot, 3 resource, 7 building. Resident IDs start at 1. Plot 0 is valid. Timber is 0 and ore is 1. |
| `Controller(token)` | Wallet and u64 control version. Starts at 1 and increases on acceptance, including a return to a former wallet. |
| `CanAct(wallet, (kind, id), expected, action)` | Preflight principal, version, action and handover. Execution rechecks sender, ticket, title, amount and inventory. |

[Authorization](src/protocol/mod.rs) expects `(control_version: u64, rule_version: u32)` on resident writes. Both sides use the same resident version. Anyone can trigger timeout cleanup. Before a resident exists, `Born` binds the rule version and deadline. The standard build uses rule v1. Survey and handover receipts keep the accepted rule version.

The [SDK](../../sdk/protocol.ts) combines `worldKey` and `objectKey`. The original Genesis address remains the origin across successor programs, beneficiary changes, transfers, and business replacements. A fresh DEV world gets a new origin. Historical records retain their issuer. Address aliases cannot duplicate assets. Isolate transactions and receipts by actual programs, signer, and request. The SDK function `worldId(x,z)` encodes a plot.

<a name="初代授权流程"></a>

## Initial authorization

The [registry](../world-registry/README.md) introduced in P4.3 holds no business funds and cannot replace the ledger. Network genesis hash and initial ledger address identify the world. Only the global first generation is supported, with `scope = (partition: u32, generation: u32) = (0, 1)`.

1. The registry derives three addresses from code hashes and deployment salt and checks its own address. Both business constructors pin the registry `root` and respective `attest` headers.
2. Anyone can invoke `RequestBinding()` on both programs. Each sends its binding. The registry checks the actual sender, ledger and entry pair, registration header, network, code hashes, project recipient, and authority accounts.
3. After both attestations, anyone may trigger `Activate()`. The registry fixes the destinations and messages. Each program accepts `Grant` only from this registry and refuses new orders until granted. Retries preserve the original grant height.
4. `Descriptor()` reports network, addresses, code hashes, beneficiary, authorities, scope, generation, and grant height. `Registration()` reports registry, scope, generation, and local grant height, with 0 indicating inactive. The [SDK](../../sdk/worldRegistry.ts) requires both records and the registry to agree with trusted deployment data and actual code.
5. Append scope to birth, forwarded enrollment, survey, purchase, gathering, preparation, handover, and protection calls. Reject mismatched scope or generation and refund attached value. Public cleanup and retries validate the original order separately.

This process cannot seal or assume control of a later generation.

<a name="合约生命周期与玩家保护"></a>

## Lifecycle and player protection

### Module registration

[Lifecycle](src/protocol/lifecycle.rs) and the [SDK](../../sdk/lifecycle.ts) keep the ledger and signing entry separate. `Modules` reports kind, address, code hash, interface, schema, permissions, effective height, predecessor, and successor in order. Standard ledger values are 23, 17, and 1 for interface, schema, and permissions. Birth uses 23, 4, and 2 and can only submit registrations. Activation records the first grant height. Check all three programs' actual code IDs, initialization, manifest, and reverse birth binding at one finalized block. Never enable code solely from a self-reported hash.

Standard governance and emergency accounts are empty. The Cargo `rehearsal` feature produces a separate random-salt test build without writing the deployment manifest. Standard SDKs reject rehearsal privileges. Charlie and Dave simulate emergency and governance respectively. Neither role can be assigned to the project Pure Proxy, birth entry, or world program.

### Pauses and write freezes

`Lifecycle` reports phase, height, authorities, last pause per module, notice, and archive result. `Pause` covers 1 exploration, 2 purchases, 3 gathering and preparation, 4 birth, and 5 transfers. v23 also defines 6 travel. Standard deployments lack a pause account and v20 rehearsals accept only the first five. A reason needs a letter or digit, accepts Chinese text, and allows up to 128 bytes. A pause lasts at most 120 blocks (about 6 minutes), followed by a per-module cooldown of 120 blocks (about 6 minutes). No early extension. Public exits, refunds, and accepted survey settlement continue.

| Phase | Transition and restrictions |
| --- | --- |
| 0 · Normal | Rehearsal governance calls `Announce` with candidate address, code hash, and a unique proposal digest. |
| 1 · Notice | After 12 blocks (about 36 seconds), new business stops. |
| 2 · Drain | Cancellation, veto, cleanup, and expired refunds remain available. Without archival within 1,200 blocks (about 1 hour), normal operation resumes. Old proposals cannot replay. |
| 3 · Archive | `Archive` rechecks caller, phase, proposal, and digest before recording final height. Permanently read-only. Existing queries work and the ledger refunds new birth requests. |

In phase 2, `Checkpoint` checks pending business, resident indexes, plot counts, titles, prepared land, and supply. Handover deposits, pending surveys, and unconfirmed protection changes block archival. Blake2s256 covers the fixed domain, world, schema and rule versions, and SCALE-ordered Matrix. Invalid exits cannot affect the digest through new receipts.

`verifyArchive` checks finalized origin, proposal, candidate, timing, code, and digest. The rehearsal ends there. No write authority or spendable assets move. v8 and v9 lack the freeze entry. Production succession would need votes, actual successor code and state checks, batched snapshots, payment reconciliation, and exclusive writer transfer. The full digest suits small DEV worlds only and cannot replace a financial audit.

### Optional transfer protection

`Protect(nonce, action, token, expected, target, delay, ticket, scope)` expects two u64 versions for control and protection.

[Protection](src/resident/security.rs) returns configuration version, guardian, delay, pending change, and earliest acceptance height. The SDK's `readProtection` also fetches control version and current transfer ticket. `quoteProtection` binds the two reviewed versions. Only network fees apply.

| Action | Authority and effect |
| --- | --- |
| 11 · Propose | The owner nominates a different wallet and a delay of 1–300 blocks (about 3 seconds to 15 minutes). Zero address and delay request removal. |
| 12 · Confirm | The incoming guardian confirms, or the owner confirms removal. Apply the old delay for replacement or removal. The change expires 600 blocks (about 30 minutes) after the earliest confirmation height. |
| 13 · Cancel | Owner or previous guardian cancels the pending change. |
| 14 · Veto | Current guardian vetoes a specific ticket. Return the deposit to the original payer. A stale ticket cannot affect a later offer. |
| 15 · Cleanup | Anyone may clear expired changes. |

Configuration changes and transfers exclude each other. Protection starts disabled. Its wait fits inside the existing acceptance window. Acceptance clears the former configuration and increments the control version. A guardian can veto only, with no withdrawal, signing, or recovery authority. Repeated vetoes may obstruct transfers or protection changes. Production recovery remains unresolved.

<a name="资产与资金"></a>

## Assets and funds

### Payment evidence

[Funds](src/settlement/funds.rs) and business receipts share the world program, original payer, and wallet-scoped nonce. Query the original address after a handover. Birth only forwards value. Malformed, duplicate, and frozen requests return unaccepted funds without overwriting earlier orders. Zero-value calls have business receipts only.

| Call | Result |
| --- | --- |
| `Money()` | Total received equals escrow + unsent dues + sent project payments + sent refunds + inaccessible locked funds + verified native burns. All amounts are base units. Verified native burns are currently zero. |
| `Order(wallet, nonce)` | Original message, acceptance height, value, optional settlement message and height, locked amount, and payables. Purpose 1 denotes project share and 2 original-payer refund. Each stores recipient, amount, attempts, optional outbound message and height. |
| `RetryPayment(wallet, nonce, index)` | Anyone may pay gas to retry an entry without an outbound ID. Index starts at zero. Recipient and amount are fixed. Duplicate payment is prohibited. |

Survey and handover escrow settles on reveal or acceptance. Expiry, cancellation, veto, and refusal follow the original order. Unsent payments block archival. Operators must separately reconcile sent transfers before archival because the contract cannot read external events.

The [SDK](../../sdk/assets.ts) merges receipts and payments at one finalized height in `readOrder(nonce, wallet?)`. It maps Gear height to the native block and matches message ID, source, recipient, amount, and adjacent Gear Bank transfer. Only immediate matching deposits return `credited` with block hash and event position. Missing, pruned, mailbox, or changed-format evidence leaves a payment `sent` pending archive-node review. Only `due` allows `retryPayment`. Account separately for handover restrictions, construction escrow, and permanently locked funds.

### Resources and property

- `readLedger()` reads funds, resource catalog, and totals at one finalized block. Timber and ore are finite. Per resource, supply equals unallocated + remaining deposits + inventories + escrow + installed + unrecoverable consumption. Preparation records actual consumption. Demolition rounds recovery down from the original materials and counts the remainder as loss.
- `Title(id)` returns elevation, use, owner ID, jurisdiction, separate user, restriction bits, revision, building ID, and open order. Uses 0–4 mean public, for sale, private, prepared, and built. User 0 follows title. Restriction bits 1, 2, and 4 forbid building, transfer, and gathering respectively. Jurisdiction changes cannot change geology or original reserves. First sale requires revision 0. Gathering and preparation check the title revision.
- `EstateOrder(id)` stores plot, former owner, locked revision, expiry, buyer and control version, building kind, materials, recovery basis points, recipe version, outcome, recovered materials, and demolition flag. A completed order ID becomes the permanent building ID. SDK `readTitle(id)` includes pending order and attached building. Transfer includes land and fixed buildings, preserves independent usage rights, and excludes inventory and design drafts.
- In estate rehearsals only, governance uses `RehearseZone` for jurisdiction, use, and restrictions. Residents use `RehearseEstate` with 16 start, 17 finish, 18 cancel, 19 name buyer, 20 deliver, 21 demolish, or 22 public expiry cleanup. Orders lock plots for 100 Gear blocks (about 5 minutes), then allow only cancellation or cleanup. Recipes use 2 timber at 50% recovery or 4 timber plus 2 ore at 75%. Standard builds reject these operations. Production construction, nationality, sale payments, cross-border tax, and national currencies remain outside this exercise.

## Initial state

`New(developer, birth, network, codes, authorities, root, attest)` requires a nonzero recipient. DEV v23 tooling binds a verified [native Pure Proxy](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-project-control.md). The runtime enforces financial authority, delay, and veto.

The program address supplies the randomness subject. A 4 × 3 partition grid places 12 origins within 6 cells of each partition center on each axis, at least 52 cells apart. Each reveals 3 × 3 plots. All 108 start available for first sale without discoverers or owners. Center markers have no special purchase, gathering, or preparation rights. The sparse table records other plots on reveal.

The finite initial test budgets are 16 timber and 8 ore times total capacity. Deduct allocations starting at genesis. Actual per-plot deposits vary.

| Region | Canonical u64 plot encoding |
| --- | --- |
| First 256 × 256 | IDs 0–65,535. `x = id % 256 - 128`, `z = floor(id / 256) - 128`. |
| Outside | `65536 + (z + 524288) × 1048576 + x + 524288`. Both axes range from −524288 to 524287. Never use the outer encoding for an initial plot. |

See [grid conversion](../../sdk/worldGrid.ts). Once all 65,536 initial cells are revealed, the next round permits connected outward growth without a predefined outline. Every new plot, including sea, consumes capacity. At 39,765,626,880 plots, open-neighbor masks become zero while existing ownership, gathering, and travel continue.

If distinct targets exceed remaining capacity, sort by ascending domain-2 digest of round seed and plot ID, retain only the available slots, then resolve competing claims per plot. Refund unsuccessful requests.

## Resident enrollment

The deployer derives addresses from each program's Wasm and a shared 32-byte salt committing to network, code, recipient, authorities, and manifest. Constructors bind the programs. The SDK checks `Binding`, target, `Enroll` header, and initial model count. From v14 it also checks catalog world, version, character category, and `EnrollEdition` target. New instances isolate identity, title, and inventory.

1. Submit `Born(nonce, tile, name, model, gender, rules, valid_before, scope)` to world-birth with the quoted payment, initially 1 TVARA plus network fees. Names require 1–24 Unicode scalars with a letter or digit. No surrounding whitespace, controls, or prohibited invisible characters. Original calls require a model from 1–24 still at edition 0. For a published edition use `BornEdition` with version and digest after scope. Gender codes are 0 unspecified, 1 male, 2 female. Records are public. Avoid sensitive personal information.
2. Birth forwards the actual sender and original `MessageId` to its sole ledger. A successful forward does not guarantee registration. Only the bound Birth may call `Enroll`. The ledger checks terrain, assigns a serial, and writes the birth atomically. Failed forwarding creates no partial identity. Birth grants neither title nor purchase priority.
3. An account can be born once per continent. The birthplace is immutable. Multiple residents may use the same revealed dry plain or plateau (class 1 or 2), including public, listed, or privately owned land. Exclude mixed water cells, slopes (≥3), and water (≤0). Sales and priority periods do not affect eligibility. Administrative history can reference world, plot, and height independently of birth. No current city or nationality assignment.
4. `Census()` returns birth program, population, eligible plot count, and record version. `Resident(who)` optionally returns serial, plot ID, height, milliseconds, original signing message ID, birth name, model, and gender. `Account(serial)` looks up the current holder. A Gear `MessageQueued` message ID differs from the extrinsic hash.
5. Check finalized `Resident` and `Receipt` records. The SDK never signs again automatically. The current holder can survey, buy, gather, and prepare. Anyone can trigger timeout refunds. Birthplace imposes no transaction distance restriction.
6. On success, send half to the project and permanently lock half in Genesis. `Money` tracks the locked balance without a withdrawal entry. This does not establish native supply reduction. Early rejection by Birth refunds attached value without a Genesis receipt. Rejection by `Enroll` refunds the birth payment. Network fees remain spent.

SDK `modelCatalog()` returns count and publication authority. `modelEdition(model)` reads the current edition, `modelPublication(model, revision)` its publisher, and `birthEdition(serial)` the original birth edition. Supply the reviewed edition and digest through `profile.edition`. Neither SDK nor ledger silently upgrades the selection.

## Resident identity and control proofs

Service 3, `ResidentIdentity`, returns birth, current control, and transfer history on a separate route. Send a complete world-scoped reference externally. The ledger uses a nonzero serial internally. The control version equals successful transfers plus one. Control indexes and the global transfer log append consecutive entries in pages of 64. Before archival, check both ownership directions, mint quotas, original editions, handover history, and settlement receipts. An earlier digest cannot serve as a v15 checkpoint.

Conflict bits from `ControlOf` are preflight hints. Offering and accepting both recheck survey, property delivery, and protection conflicts. Manage one-time proofs with `ApproveProof`, `ConsumeProof`, and `RevokeProof`. They grant no signing or asset authority. See the [v15 interface](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v15-abi.md). Run `npm run identity:test -w @myaiworld/vara` against an isolated standard DEV instance.

<a name="居民-nft-与双签交接"></a>

## Resident NFT and two-party handover

[Residents](src/resident/residents.rs) stores birth records, first mint by wallet, and current ownership. [Transfers](src/resident/transfers.rs) handles offers and acceptance. Ownership, discovery, inventory, and surveys use the nonzero u64 resident ID. `Page` returns a wallet and resident ID pair for each discoverer and owner, both zero when absent. Read original receipts by signer. Refresh plots when the transfer counter changes.

| Call | Result or action |
| --- | --- |
| `TokenOf(who)`, `BalanceOf(who)` | Current ID or 0, balance 0 or 1 |
| `OwnerOf(token)` | Current wallet or all zeros |
| `TokenMetadata(token)` | Optional original signer, birth world and entry, original record |
| `Handovers(who)` | Total transfers, prior mint flag, optional outgoing offer, up to eight active incoming offers, validity in blocks. Entries contain token, sender, recipient, ticket, expiry. |
| `Handover(nonce, action, token, target, ticket, expected, valid_before, scope)` | 7 offer with ticket 0 and quoted payment, initially 1 TVARA. Actions 8 accept, 9 cancel, and 10 decline require zero value. Target always means recipient. Follow-ups bind the ticket. Offer receipt states are 0 rejected, 1 escrowed, 2 settled, 3 refunded. |
| `HandoverFee()` | Escrow amount independent of birth, initially 10¹² base units |
| `ExpireOffer(token, ticket)` | Scheduled or public cleanup verifies height and ticket. Stale and repeated messages cannot refund twice. |
| `TransferAt(index)` | From 1, returns token, former owner, new owner, transfer height, and acceptance message ID. |

The sender prepays. Acceptance sends half to the project and locks half in Genesis. The recipient pays their network fee only. Cancellation, refusal, or timeout refunds all escrow to the original sender, excluding network fees. Clear delayed offers before reapplying. Check actual credits separately from refund instructions.

Only one outgoing offer is allowed per resident. Terms freeze on acceptance of the order. Default lifetime is 600 blocks (about 30 minutes), excluding the expiry height. Reject an occupied recipient on both offer and acceptance. Swap ownership indexes atomically without scanning plots. Pending surveys block offers. Active offers block travel, purchase, survey, gathering, and preparation. Remaining priority follows the resident without an extension.

## Wilderness queries

| Call | Fields in encoding order |
| --- | --- |
| `Config()` | Side, target capacity, center IDs, survey unit fee, first-sale price, priority, registration window, purchase batch limit, project recipient |
| `Status(who)` | Height, round, deadline, revealed count, locked survey and first-sale totals, sold count, pending IDs, optional last result with round, registered IDs, and total charge |
| `BirthRules()` | Birth fee and cumulative births by nearest center in Config order. Use Manhattan distance and the first center in a tie. |
| `Page(start)` | Up to 256 revealed entries in ascending ID order. Each holds ID, discoverer, owner, sale category, elevation, timber, ore, priority deadline, reveal round, preparation flag, initial deposits, open-neighbor mask. West, east, negative z, and positive z use bits 1, 2, 4, and 8. |
| `Inventory(who)` | Global gathering counter, personal timber, personal ore |
| `Territory()` | Origin-centered bounding square side, phase capacity (65,536 then full cap), reserved genesis seed, prepared count |
| `Supply()` | For timber then ore, ID, total, unallocated, remaining deposits, inventory, escrow, installed, permanent consumption |
| `Evidence(round)` | Settled randomness and source height for review |
| `Receipt(who, nonce)` | Optional action, status, round, IDs, charged amount, refund, and accepted rule version. Settled survey IDs include winners only. |

Read all pages at one finalized block. Resume at the last returned ID plus one. The recent registration list includes unsuccessful targets. Cross-check the plot's round and discoverer. Zero address denotes absence. The `sale` flag stays true after purchase, so check the owner and priority window too.

## Wilderness writes

Read `Rules` for new orders and `RoundTerms` for an open round. Values here are the initial v1 settings. Use a nonzero random u128 nonce per player request. Deduplicate by program and sender. Return duplicate value without overwriting receipts. Empty or oversized batches and zero nonces create no receipt.

Actions 1–6 denote survey, purchase, gathering, preparation, timeout, and birth. Actions 7–10 cover handover. v23 adds 23 travel and 24 travel plus registration. Receipt states are 0 rejected, 1 registered, 2 complete, and 3 expired refund. While pending, only travel is charged. A combined order can still have a fare in state 0 or 3. The SDK caches recent nonces by network, program, and account. On refresh, query the chain without resubmitting.

| Call | Acceptance and result |
| --- | --- |
| [v23 Move, Register, MoveAndRegister](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v23-abi.md) | Bind starting plot and position version. Charge for entering each plot along a route of 1–256 steps. A valid travel leg settles independently. The landing plot and 1–10 distinct eligible unknown targets must form an edge-connected set, regardless of selection order. One entry per resident per round. `SurveyLimits` reports 32 requested cells across up to 8 players, counting competing requests separately. |
| Legacy `Register(nonce, token, round, ids, expected, valid_before, scope)` | v23 rejects and refunds. Earlier versions took 0.01 TVARA per cell for 1–4 distinct unknown cells, each adjacent to revealed land. One application per account, up to 8 accounts per round. Entire batch succeeds or returns false and refunds. |
| `Settle(round)` | Self-message only. First entry at H opens the round. Stop registration and allow settlement at H+8 (about 24 seconds). One discoverer per plot. Refund unsuccessful cells. Fixed seed and coordinates determine original terrain. Round input affects abundance and first-sale selection. |
| `Expire(nonce, round)` | If still pending 8 blocks (about 24 seconds) after cutoff, anyone may refund survey prepayments and advance the round. Fares stay charged. Stale messages cannot settle again. |
| `Buy(nonce, token, ids, expected, valid_before, priority_mask, scope)` | 1–4 distinct eligible plots, 1 TVARA each. The discoverer alone may buy during [S, S+200) from settlement S (about 10 minutes). Then the first accepted buyer wins. Entire batch succeeds or refunds. |
| `Harvest(nonce, token, id, kind, remaining, n, revision, expected, scope)` | Zero value. Timber 0, ore 1. Match remaining amount and take 1–10 available units. Public land permits any eligible resident, sold land requires the effective user, listed land forbids gathering. Debit and credit atomically. |
| `PrepareLand(nonce, token, id, revision, expected, scope)` | Zero value. Owner only, elevation 1–3. Spend 2 timber and 1 ore. Reject repeats, insufficient inventory, or unauthorized calls. |

One TVARA equals 10¹² base units. All charged exploration fees and half of first-sale proceeds accumulate in `burn`. The project receives the other half of first sales. Fares appear separately in `TravelTotals` and are already included in locked `Money`. **The program cannot withdraw or transfer the locked balance. There is no proof of native burning.** Network fees are separate. Queuing proves submission only. Check finalized state after disconnection and verify recipient credits independently of refund instructions.

<a name="规则账本与订单快照"></a>

## Rules and order snapshots

The accepting world stores [rule history](src/protocol/rules.rs) by effective height. v20 applies world-wide on DEV. Version one starts at height zero with zero proposal and digest. Subsequent digests cover SCALE-encoded domain, world, proposal, parent version, start height, prices, and windows. Rules and succession notices exclude each other and share proposal deduplication.

| Call | Semantics |
| --- | --- |
| `RuleVersion(id)` | Published or next version, activation height, proposal, digest, four prices, and three windows |
| `ScheduleRules(proposal, parent, start, prices, windows)` | Rehearsal governance only, zero value. Give at least 12 blocks (about 36 seconds) of notice. Allow one pending version. No overlap with existing rounds or identical resubmission. |
| `OrderTerms(who, nonce)` | Quote version and expiry, resident ID, accepted price, original targets, earliest acceptance or close, expiry or cleanup, fixed project address, and priority mask. Rejections zero the accepted price and windows. Cross-check `Order` and `Receipt` for payment, version, charges, refunds, and messages. |
| `OfferTerms(token)` | Active ticket, escrow version, and original price. Guardian delay remains anchored at offer creation despite later window changes. |
| `RoundTerms()` | Round version, original window, and next activation height. Before opening, returns the usable version and window. |

DEV price bounds in TVARA are 0.01–0.05 for exploration and 0.10–10 each for first sale, birth, and transfer. Increment is 0.01. Priority spans 50–1,000 blocks (about 2.5–50 minutes), survey windows 4–32 blocks (about 12–96 seconds), and offers 600–2,400 blocks (about 30 minutes–2 hours). Increment is 1 block (about 3 seconds). Splits, recipients, maximum protection delay, plot limits, and player limits are excluded. Production bounds and governance remain undecided.

The SDK sets expiry to finalized height plus 120 blocks (about 6 minutes). Reject from that height onward. The birth entry forwards the original version, expiry, and value. The ledger judges at acceptance height. Rejected orders return business value, excluding network fees. Accepted offers keep their original terms. Acceptance, refusal, and cancellation still require the original ticket and control version. First-sale priority uses the lowest bit for the first requested plot. Requote after crossing a priority boundary. Title revision and jurisdiction must both be zero.

A round can close exactly at the next activation height but cannot open across it. Keep the accepted price, window, and priority period. From the first cleanup height, late self-messages cannot draw winners. Anyone may call `Expire` for a refund. A single ledger settles each round.

## Local regression commands

Use the blockchain root. Run chain exercises serially with local DEV signers and a same-chain project recipient. Confirm the network and deployment effects before running any write.

| Command | Scope |
| --- | --- |
| `npm run contract -w @myaiworld/vara -- --genesis` | Build and unit tests |
| `npm run genesis:test -w @myaiworld/vara` | Separate random-salt test instance |
| `npm run catalog:test -w @myaiworld/vara` | Publisher grants, appended models, history, refunds |
| `npm run rules:test -w @myaiworld/vara` | Random-salt v20 rehearsal covering emergency limits, old offers, late birth forwarding, sale deadlines, priority, surveys and aggregate funds |
| `npm run assets:test -w @myaiworld/vara` | First-sale credits, escrow, title delivery, recovery and conservation |
| `npm run genesis -w @myaiworld/vara` | Default web instance. Matching code and salt can reuse state. Legacy deployment does not deploy this program. |

The original game parent provides the corresponding `vara:` scripts. From `vara/`, [burn-dev.mjs](../../scripts/burn-dev.mjs) is a separate real DEV transaction test. It funds a temporary account with 3 TVARA, burns 0.01 TVARA via `balances.burn`, verifies `Burned`, and returns the remainder. Do not share Alice with concurrent tests. This test never handles game funds.

## Optional social profile

The `social` feature adds the read-only Neighborhood service at route 10 for new worlds. It keeps the ordinary release layout unchanged when disabled. Use [the isolated build](../../scripts/README.md#static-game) to run the feature tests, check both sets of call headers and produce the pinned artifact. Never substitute this build into an existing ledger.
