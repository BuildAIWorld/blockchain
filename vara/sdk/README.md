# Vara transactions and queries

[Birth selection](foundationTiles.ts) samples a global rank without modulo bias, resolves TileRegion and TileAt and verifies the revealed cell on one finalized snapshot. A collision with the excluded plot makes one more draw over the other ranks. [Submission](foundationActions.ts) checks the tile again without filtering by elevation. The historical Genesis client keeps its own terrain rule.

The ABI 45 reader verifies the [release manifest](../scripts/foundation-contracts-v45.json), initial survey windows, ordered genesis centers, partition code, scope, owning World and world salt and the 400,000,000-cell cap. [Quotes](foundationActions.ts) check priority on all terrain and title, restrictions and timing for harvest. [Package staging](../scripts/sdk-package.mjs) injects the reviewed solo binding only for direct game and Council exports. The ABI 37 deployment records remain separate.

[The private DEV adapter](diffusionDev.ts) checks a separately verified ABI 37 multi-account journal against the connected first block, directory, code catalog, ABI hash, grid and peer addresses. It exposes the existing Foundation snapshot and transaction methods to the local experiment only. It is excluded from public npm entry points and does not relax the public single-wallet checks.

[Viewport reads](foundationTiles.ts) read 64-row bitmaps and 46-byte cells from verified partitions at a single finalized hash. The last viewport caches only immutable cells. [Wire decoding](foundationWire.ts) converts signed pairs to SDK keys, separates non-spatial serials and restores archived orders and sealed rounds. The raw Council inspector displays native contract results. [Map assembly](foundationMap.ts) checks the reveal count and cumulative generation against Land at the same block, reads matching titles and resolves holders. [Surface queries](foundationViews.ts) reuse batch results. Changing the compiled schema requires the corresponding reviewed deployment and code list. [Grid codec](plotGrid.ts) delegates to the installed Protocol implementation. Version 11.0.0 uses Protocol 0.3.0 and [ABI 45 solo](../scripts/game-dev-v45-solo.json). Older worlds require their original clients. See [public API](PUBLIC.md#plot-addresses-and-map-coverage).

Adapt messages, SCALE codecs, wallets, finalized snapshots, and receipts. Use shared coordinate and route encodings with a user-confirmed path. Frontier selection, route search, and terrain simulation belong outside this SDK. Generate call headers from program metadata.

In [v26](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v26-abi.md), [worldRegistryHeaders.ts](worldRegistryHeaders.ts) exports office headers. [worldRegistry.ts](worldRegistry.ts) validates the optional charter. The committee must be empty or have two valid members. Read `Mandate` for historical founding authority and `Current` for the incumbent. Tests must leave the web manifest unchanged.

[Vara](../README.md) · [Contributor instructions](../../AGENTS.md)

## Single-founder DEV

Address book revision 11 selects the same ABI 45 deployment for both direct entries. Published 7.0.0 remains on revision 7 and ABI 38. [Finance](councilFinance.ts) recognizes the single delegate only when the reviewed founder created the Pure, both seats are vacant, there is no multisig roster, and the live proxy policy matches. Without a reviewed roster, [permissions](councilCapabilities.ts) omits new group assignments. Run the installed [smoke check](../scripts/sdk-smoke.mjs) against the original DEV before any office changes.

## Council rule history

[councilRules.ts](councilRules.ts) compares the three ledgers through the existing [record decoder](foundationRules.ts). [foundationCouncil](foundationCouncil.ts) supplies a single pinned frame with read caching. See [public results](PUBLIC.md#council-rule-history) for agreement, missing data and units. No signing plan uses this read-only helper.

## Council rule scheduling

[prepareRuleSchedule](councilManagement.ts) is exported through [publicCouncil](publicCouncil.ts). [Council snapshots](foundationCouncil.ts) expose the verified rule notice in `rules.notice`. It is distinct from the limit and voting notices. Draft preparation and the signing plan share Gear bounds and tuple checks. The signing plan reads the verified client's timing independently. See [draft usage](PUBLIC.md#g1-fee-and-timing-drafts) for reuse and the short-margin case.

## Direct wallet addresses

[address.ts](address.ts) supplies the [public account API](PUBLIC.md#account-addresses) for game, council and node. Identity normalization, wallet selection, account inputs and receipt signer checks use the same AccountId32 conversion. [Council permissions](councilCapabilities.ts) accepts wallet aliases for read-only discovery. It treats malformed and all-zero selections as unselected. [Council finance](councilFinance.ts) also rejects the zero key in write inputs. Snapshot identifiers remain unchanged.

[connectWallet](wallet.ts) uses the selected provider in `window.injectedWeb3`. In transaction-only mode, it presents one Vara SS58 address (prefix 137) per valid AccountId32 from that provider. Restoring a tab and account updates accept other SS58 prefixes for the same key. [Transaction selection](transactions.ts) checks the owner and uses the original injected address for that account. Removing a key invalidates signing. Network-specific accounts still have to match the selected genesis. An address alone cannot identify a network or its balance.

## Resident travel

For deployment 23, `openWilderness` verifies registry and survey manifests. A snapshot includes the finalized hash `at`, program, deployment, separate purchase and survey limits, birthplace in `person.tile` and current `position`. Use `surface(at, id)` only on revealed plots. Pass an ordered path, fare in base units and optional targets to `quoteTravel(snapshot, path, fare, targets)`. The SDK compares the contract quote and checks identity, location revision, rules and expiry before submission. The ordinary `quote('explore', …)` remains for legacy deployments.

Use `journey(at, serial, revision)`, `exploration(at, nonce)` and `orderAt(at, nonce)` for replay and payment reconciliation. Combined action 24 with status 0 retains travel and declines registration. Never infer credit from the ledger refund alone or resubmit automatically.

`sky(at, id)` and `weather(at, id)` expose public conditions. `conditions(at, id)` combines local cover with the registry clock for deployments 22 and 23. It returns null on hidden terrain and rejects inconsistent heights or slots. Local time is measured in game milliseconds since local midnight.

Use `finalizedHash()` to pin public sky and regional samples without loading the land or wallet inventory.

## Resident services

For a connected deployment 23 wallet use `services(snapshot, orderNumber?)` for a pinned view of the charter, pending role changes, payer bond and first workshop grant. Only the reviewed issuer 1 code, edition, terms, registry and active writer are accepted. A historical serial must belong to the current resident. During production migration no provisional balance is spendable. `serviceActions(view)` lists candidate actions. `quoteService(view, action)` checks the current ledger and derives one transaction. Call submit once after confirmation and re-read the ledger. Finality only proves queuing. A released bond still requires separate verification of the payer's credit. Handover rejects a pending reservation.

Surface reads on deployment 23 check the corner mean, relief, water class and field bounds before returning public terrain.

## Council browser adapter

The separate `@myaiworld/vara/council` export provides `open(pin)` and [public types](councilTypes.ts). [Council reads](councilRead.ts) pin block 1, check DEV, registration, module hashes and schema, and use a single finalized hash per snapshot. [Governance](councilGovernance.ts) verifies motion bytes, roles and ledger state. [Native evidence](councilFinance.ts) derives Pure and multisig addresses and returns bounded transfer pages with explicit gaps. Order credits require matching delivery events. Transaction inclusion alone cannot establish business settlement.

[Plans](councilPlan.ts) restrict actions to the solo DEV charter and the recognized proxy policy. [Sessions](council.ts) support [unsigned selection](PUBLIC.md#council-account-selection) from the connected wallet. Only explicit legacy login requires signRaw. A new selection invalidates pending work before reading accounts. Preview validity is 16 native blocks. Signer, authority, terms and fee are rechecked before and after signing. No automatic resubmission. Call `close()` when replacing a connection. Use the [isolated scripts](../scripts/README.md#council-dev) for integration.

## Direct game

[direct.ts](direct.ts) binds the build to one network and watches finalized heads. [gameEndpoint.ts](gameEndpoint.ts) defaults to loopback DEV. The workspace replaces it only in a temporary build alongside the matching genesisDeployment.ts. Public builds require Vara testnet genesis, WSS, TVARA, 12 decimals and the verified registry and module codes. Mainnet is unavailable. The [wallet entry](wallet.ts) exports watchNetwork, gameNetwork, gameConfig, connectWallet and openWilderness. Transaction-only connection can use signPayload without signRaw.

The historical social build and matching contract scripts are available together in Git at fa86768. The installed binding in [neighborhood.ts](neighborhood.ts) is unchanged.

[neighborhood.ts](neighborhood.ts) exposes social, people, messages and quoteSpeech on the client. Cache membership by district and activity version. Older mobile worlds sample serials incrementally without speech. The separate Message target must have the reviewed code ID, initialized state and an immutable binding to this world. A speech quote reads its Rate, checks Genesis Presence at the same finalized hash, estimates gas for the cross-program call and checks available funds. The adapter checks the binding, rate, location and authorization again before signing. Only Message receives the transaction. The signed value is zero. Queueing alone never proves delivery. Read the matching plot record at a finalized block.

## Foundation DEV client

[openFoundation](foundation.ts) takes an explicit registry and world commitment, verifies all selected code, program addresses, reverse bindings and activation, then creates finalized snapshots. Use [conditionsAt, residentAt, councilAt, accountsAt and motionAt](foundationRead.ts) with one snapshot per view. Missing delivery, no charter and an invalid reply have different outcomes. Order credits still require transfer evidence. The typed target builder only encodes messages. Caller signing and settlement checks remain separate.

[Reviewed selectors](foundationHeaders.ts) include reply routes, code IDs and raw sizes. Regenerate only after independent release review with `node scripts/sdk-bindings.mjs --generate` from vara. The read-only comparison uses `npm run check:foundations`.

## Foundation queries and actions

[Foundation](foundation.ts) verifies the network, creation commitment, actor set, installed code and peer bindings. Each snapshot reads one canonical finalized block and shares repeated queries. Simulation concurrency is bounded per client. [Queries](foundationRead.ts) reconcile the three ledgers and read resident, environment and governance facts. [Quotes](foundationActions.ts) bind caller, epoch, route and value to the selected program. [Receipts](foundationReceipt.ts) use the program role, original payer and nonce. An ambiguous lookup fails. Always distinguish inclusion, pending work, committed movement, survey outcome and recipient credit.

## Foundation browser adapters

[Game](foundationGame.ts) composes the [map](foundationMap.ts), [districts and weather](foundationViews.ts), [services](foundationServices.ts) and [checkout](foundationPay.ts). A transaction uses one signer, one target, a newly checked controller version and a fresh simulation. Cached reads use at most eight finalized frames. The map still loads every revealed page when its counters change.

Local weather reuses Land stock from the last fully validated map page on the same snapshot (up to 256 plots). A different frame, an absent plot or a missing page requires the original detail query. The returned stock is copied. This index never authorizes an action or supplies ownership checks.

[Council](foundationCouncil.ts) verifies the charter, code IDs and native project proxy. It resolves motions, admission status and Land grants separately. Governance, Registry and project finance have distinct transaction targets. Browser entry points require explicit local pins. Missing or inconsistent evidence cannot authorize a signature.

For a combined move, a rejected receipt with a positive fare confirms arrival only. With a zero fare it means the entire move was refused. [Order reconciliation](foundationReceipt.ts) checks the latter against the original attachment, empty journey terms and refund recipient. A payer and nonce search checks every ledger for orders and terms before reading the unique matching receipt. Use `gameReceipt` with a specific ledger for outstanding requests.

The [static game adapter](foundationGame.ts) accepts six committed base programs plus Message in an unchartered world, or ten chartered programs with an optional eleventh Treasury. The World v4 descriptor always has eleven slots and a verified Timing tuple. The directory must verify every selected peer first. An absent charter yields no staking or manufacturing actions. Missing committed programs, incomplete charter configurations and a missing Message program fail closed. The combined browser build uses the game pin for read-only Council access or the complete chartered pin for signing.

In the [foundation wallet](foundationWallet.ts), `varaWallet.atlas(genesis, address)` exposes only the native balance reader. It checks the DEV chain and first block. Call `availableBalance()` for the exact decimal TVARA available to the selected wallet, including before birth. Call `close()` on account change or dismissal. Country lists, country snapshots, land and passport clients remain unavailable.

## Survey and purchase APIs

Deployment 30 uses surveyEvidence for the two samples, ordered activity and closed-round inputs. Read current surfaces through WorldTiles.Cells. Purchase quotes bind the finalized start, revision, path, targets, priority mask, amount and controller. Use the purchase field on the original receipt for arrival, fare, unit price and per-cell reasons. A missing reply after authorization can use resumePurchase with the same nonce and no new deposit. Keep the original wallet and distinguish refund credit from a pending transfer.

## World v4 game snapshots

[Rule reads](foundationRules.ts) pin round terms, birth rules, transfer fee and expiry, travel manifest and survey limits to one finalized frame. The wallet distinguishes `worldVersion: 4` from `deployment: 30`. The SDK verifies the active travel weights, compares the final route with `QuoteRoute` and rechecks the quote before signing. A zero total cannot open a trip or purchase. Existing offers use their original `OfferTerms`.

Read Settlement.RuleStatus on Resident, World and Land, Conversation.Windows on Message and Settlement.RuleByVersion for original escrow. Use capabilities for affected actions and keep zero prices distinct from unknown values. Unavailable prices yield empty total arrays. Unavailable splits and aggregate locks are undefined. `Settlement.Money` supplies actual locked funds across three ledgers, not proof of a chain burn. [Resident services](foundationServices.ts) compare `Stake.Terms` with the genesis timing and verify the workshop policy on the same frame.

## Council management

[Foundation Council](foundationCouncil.ts) exposes `snapshot`, `observation`, `burnOrder`, `catalog` and `inspect` on verified local DEV. The [catalog](councilExplorer.ts) derives routes from the reviewed selectors and [Rust signatures](councilExplorerAbi.ts). Only reviewed read-only entries, including asynchronous getters, accept [typed fields](councilExplorerInputs.ts); integer results preserve full width. Use the exported types and permissions from /council. No wallet capability is available in the seven-role profile.

[Management](councilManagement.ts), [routing](councilFoundationPlan.ts) and [recovery](councilRecovery.ts) produce typed operations only. Recheck authorization, current epoch and transaction terms before signing and submission. [Effects](councilEffects.ts) link program replies to source, signer and message, then compare the target ledger. Rule dispatch stays pending when delivery to all ledgers cannot be proven. Locked tokens and native destruction are separate values.

## Published SDK

[Consumer guide](PUBLIC.md) covers the four public entries. [Networks](networks.ts) exposes metadata and a direct-build condition. [Selection](selectedNetwork.ts) checks environment and origin. [Binding](networkBinding.ts) is empty unless the reviewed packaging step selects the DEV export. Both clients verify the same world on 9944. [Council permissions](councilCapabilities.ts) describe actions, review queues and role labels. Preview intent and details are display data. Signing always rechecks the internal plan. [Deployment validation](publicDeployment.ts) checks the public build input. [Node reader](nodeReader.ts) supplies status without browser globals.

[Limit reads](foundationLimits.ts) validate the World hard bounds, active and pending versions, opening version and usage. [Council limits](councilLimits.ts) validates and decodes the exact typed motion subject. Both direct clients expose `limitVersion` on a verified frame. The game keeps eight recent frames. Discard a preview if its version or usage changes. Verify the resulting World record independently of the governance receipt.

The five limits are survey, entries, players, buy and steps. Purchase and travel use two little-endian bytes each. [Receipts](foundationReceipt.ts) retain the full bitmap and reject extra bits or missing bytes. [Actions](foundationActions.ts) compare the route against the live step limit before signing.

[Views](foundationViews.ts) expose surface 6 and directed outlets.
[Round evidence](foundationRead.ts) checks version 3 activity, historical rule windows, both scheduled samples and the settlement or expiry block. [Wire decoding](foundationWire.ts) restores the same shape from sealed records. See the [migration guide](PUBLIC.md#migrating-from-8x) for the seven Council windows and removal of external witness fields. Replay the independent data with [the partition audit](../scripts/partition-audit.mjs).
