# World ledger implementation

[lib.rs](lib.rs) registers services. [wilderness.rs](wilderness.rs) keeps the 57 public Wilderness methods in wire order. Keep sender checks, ledger updates and effects together in the corresponding handler. All handlers borrow the same Genesis instance.

| Handler | Responsibility |
| --- | --- |
| [resident_actions.rs](resident_actions.rs) | Birth, census, ownership, protection and handovers |
| [world_actions.rs](world_actions.rs) | Map pages, exploration registration, settlement and expiry |
| [land_actions.rs](land_actions.rs) | Inventory, resource supply, titles, harvest, preparation and purchase |
| [payment_actions.rs](payment_actions.rs) | Order terms, balances, receipts and retries |
| [protocol_actions.rs](protocol_actions.rs) | Binding, lifecycle, authorization, rule versions and configuration |

[map.rs](map.rs) organizes state. Keep consensus checks and state transitions here. Game Core searches routes offline.

| Files | Responsibility |
| --- | --- |
| [residents.rs](residents.rs) | Wilderness Enroll and Catalog EnrollEdition call the same Genesis registration method. It checks the bound Birth sender, scope, nonce, lifecycle, model edition and quote before enrollment. Keep immediate returns separate from refunds recorded against an order. |
| [inventory.rs](inventory.rs) | Resident balances, aggregate hand stock, harvest credits and supply totals. Preparation, estate jobs and workshop reservations use the same debit and refund operations. The caller decides eligibility under the same Matrix borrow. |
| [execution.rs](execution.rs) | Internal `execute` checks the caller's request, applies the action under the same Matrix borrow and records its outcome. Expiry uses the existing action-specific authorization path. No cross-program wait or separate balance. |
| [mobility.rs](mobility.rs), [frontier.rs](frontier.rs) | Positions, journey references, step pricing, acceptance, arrival checks, and registration snapshots under [v23](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v23-abi.md) |
| [funds.rs](funds.rs), [receipts.rs](receipts.rs) | Separate immediate fares from prepaid exploration and preserve order references and final outcomes |
| [grid.rs](grid.rs), [exploration.rs](exploration.rs), [terrain.rs](terrain.rs) | Open area, contests, settlement, genesis sites, surface sampling, finite reserve debits, and visible terrain queries |
| [climate.rs](climate.rs) | Recompute [v22](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v22-abi.md) atmosphere without terrain. Local cover shares the visibility check with `SurfaceAt`. Neither mutates reserves or land. |
| [trade.rs](trade.rs), [identity.rs](identity.rs) | Issuer grants, escrow, unique issuance, and transfer conflicts for pending orders. The workshop reconstructs tool ownership and owns derived balances and production periods. |
| [atlas.rs](atlas.rs) | [v24](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v24-abi.md) partition reveal maps and append-only round payment keys without duplicating current titles or inventories |

[Travel tests](travel_tests.rs) cover paths, concurrency, wallet changes, price changes, expiry, and full rounds. Fixed inputs test final-round ordering across partitions, scarce slots, and timeout refunds. Synthetic capacity is for local tests only. Verify production randomness separately.

The identity tests load v15 vectors from [abi.lock](../../../scripts/abi.lock) via `include_str!`. Keep the scripts directory when copying the Vara module. Production code never reads the documents. The `atlas_scale_growth_per_chunk_and_closed_round` test measures SCALE growth of reveal maps and round indexes.

[Parent guide](../README.md) · [Contributor instructions](../../../../AGENTS.md)

[social.rs](social.rs) maintains a per-district index and a global activity version. Birth and successful journeys update membership. District pages contain up to 32 residents after a serial. Presence returns the proof height and timestamp only for a matching controller, epoch, playable state, plot and position revision in an active world. [Message](../../message/README.md) consumes the proof. No conversation state or speech writes are kept here.
