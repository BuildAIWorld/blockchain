# Vara adapter tests

Run `npm test` from blockchain for [territory, purchase and harvest quotes](foundation.test.ts) and the [ABI 45 tile layout and global rank draws](foundationTiles.test.ts). These tests use local snapshots without a signer.

[Contract review](foundation-abi.test.mjs) checks the ABI 32–38 manifests and the ABI 44 resource delta, ABI 45 geographic lookup and all-terrain birth, timing, seed and archive vectors and the deployment gates for one to nine rings, title defaults, resource conservation and birth eligibility. Offline tests reject changed journals, swapped World addresses, missing ABI tables and ambiguous relay or historical audit arguments before any network access. [Explorer tests](councilExplorer.test.ts) check the ABI 44 release inventory against Rust, including the explicit list of asynchronous read methods. [Viewport tests](foundationTiles.test.ts) use [partition rows](partitionRows.ts) to verify the ABI 44 routes and exercise SCALE decoding, bitmap precision, invalidation and batching. [Frame tests](foundation.test.ts) include same-head titles, stock and surface reuse.

[Council rule comparison tests](councilRules.test.ts) exercise three-ledger history, active and waiting states, conflicting or missing replies, independent speech settings and exact zero prices and burns.

[Council session tests](councilSession.test.ts) use an in-memory extension and transaction to check unsigned selection, legacy proof requests, stale previews, revocation, original signing addresses and broadcast guards. They use no wallet keys or live chain.

[Council management tests](councilManagement.test.ts) exercise draft ID reuse, secure random failures, Gear notice and settlement bounds, changed transfer lifetimes, pending rules and stale signing windows. The fixture builds calls in memory without a wallet or node.

[Address tests](address.test.ts) check the three SDK entries, SS58 aliases and checksum errors, AccountId32 length, vacant seats, duplicate members and read-only Council actions. Use synthetic keys for fixtures.

Check version compatibility, queries, transactions, and receipts. Protocol owns route byte vectors. Game Core tests path optimality.

With the pinned Protocol distribution, TypeScript, and tsx installed, run these commands from `vara/`.

```sh
npm run build
node --import tsx --test test/*.test.ts test/*.test.mjs
```

- [Measurement tests](budget.test.mjs) cover route assignment, instrumented size, sample completeness, bank transfers and the ten-action workload. Synthetic measurement rows only exercise the calculations. Deployment tests check the seven allowed roles and reject chartered or extra programs before any upload.
- Catalog and identity tests read v13 and v15 vectors from [abi.lock](../scripts/abi.lock). [ABI tests](abi.test.mjs) cover the digest, routes, five program manifests, incorrect lengths, same-length byte changes, and office headers. They check each Wilderness delegate against its public parameter order, including adjacent values of the same type.
- [Treasury tests](project-control.test.mjs) reject mismatched solo signers, chains, code, missing creation proof and self-payment. They also check the creating signer, address, block, and extrinsic index against fixed DEV events. Rotation cases include incoming groups with announcements, incomplete multisigs, empty histories, and query failures. See [isolated native checks](../scripts/README.md#native-authorization-tests).
- [Wallet adapter tests](passport.test.ts) simulate SubWallet, Polkadot.js and Talisman accounts, including duplicate aliases, unsupported addresses, network mismatches, reconnects and account removal.
- [Council tests](council.test.ts) verify the delayed solo delegate and reject mismatched control records. [Registry tests](world-registry.test.ts) cover empty committees and address collisions.

Run `npm run check:docs` separately. [Build verification](../README.md#build-and-interface-checks) checks the actual Wasm artifacts.

[Vara](../README.md) · [Contributor instructions](../../AGENTS.md)

[Travel](travel.test.ts) checks the deployment guard, origin and authority encoding, all three travel headers, quote drift, target bounds, service routes and payment accounting.

[Climate](climate.test.ts) checks registry and ledger service routes at one hash, local visibility, weather decoding, time and mismatched slots.

[services.test.ts](services.test.ts) checks workshop eligibility, encoding, receipt replay, closed grants, migration freezes, bond maturity and handover preconditions. It uses no live addresses or signing keys.

[Council tests](council.test.ts) cover exact payment values, group membership, preview invalidation and deployment guards without a node. See [Council DEV](../scripts/README.md#council-dev) for opt-in local browser and transaction checks.

[neighborhood.test.ts](neighborhood.test.ts) covers deployment networks, text limits, district pagination, cache invalidation and plot-local message decoding, proof timestamps, controller epochs and refusal of the wrong Message code or world. [static-game.test.mjs](static-game.test.mjs) checks deployment data and rejects additional fields, DEV or mainnet. Run the blockchain workspace tests with `npm test`.

The static game tests also replay finalized head notifications. They cover skipped, duplicate and older heights, disconnection, mixed networks, repeated hashes and subscription cleanup. The separate build check uses a real WebSocket and a read-only game client.

[foundation.test.ts](foundation.test.ts) checks manifest derivation, altered peers and epochs, selector routing, hidden plots and independent payment reconciliation. Run `npm test` at the repository root.

[Foundation tests](foundation.test.ts) also cover payer and epoch mismatches, literal text, harvest limits and pending order keys. [Budget tests](budget.test.mjs) check workload cardinality and duplicate issuance using synthetic input. Use [isolated cost comparisons](../scripts/README.md#isolated-cost-comparisons) for actual chain evidence.

[Public SDK tests](publicSdk.test.ts) check build conditions, conflicting selections and expired wallet responses. The same suite rejects standalone builds without reviewed bindings, mismatched wallet sessions, expired block frames and ambiguous payer orders. Browser checks use [the foundation runner](../scripts/README.md#foundation-clients).

The foundation tests distinguish refusal before departure from failed registration after arrival. They check the full refund, malformed terms, the retained fare and the number of order lookups. Run the [restart check](../scripts/README.md#fault-recovery) for signed Development transactions.

The weather fixture checks page reuse, caller mutation, frame changes, missing cells and rejected stock. Run the [client checks](../scripts/README.md#foundation-clients) for the real cold and warm request counts.

[Budget tests](budget.test.mjs) cover production line accounting for tests and measurement-only branches. Run the [source inventory](../scripts/README.md#deployment-source-inventory) to check the actual module tree against the Wasm build.

The [commute fixture](../scripts/README.md#single-resident-commute) tests fare matching, warmup boundaries and reversed confirmations. Missing samples, a failed dispatch, an incomplete wakeup, duplicate identifiers, unexpected writers, modified payloads or unbalanced charges invalidate the report.

The budget tests also exercise page replacement, page allocation, memory identity, repeated dispatch IDs across a wait, simulation exclusion and block mismatches. See [per-dispatch measurements](../scripts/README.md#persistent-pages-and-per-dispatch-gas) for the node commands.

[History and expiry checks](../scripts/README.md#travel-history-and-offer-expiry) cover the per-stage statistics and reserve accounting. The fixtures reject a changed timer, a failed expiry reply or incorrect remaining budget, late settlement, a credit to the other wallet and duplicate or missing amounts.

The lazy-page fixture covers relocation to logical page numbers, read-only access, direct writes and writes after reads. It rejects duplicate or inconsistent pages, changed rates and addresses outside the Wasm memory range.

[Stack boundary checks](../scripts/README.md#isolated-stack-boundary) use a minimal Wasm module and the two diagnostic pins. The tests check the exported global, stack alignment, data overlap, code identity, instrumentation size and rejection of a persistent deployment.

[Deployment limit checks](../scripts/README.md#pinned-dev-deployment-limits) exercise multibyte section lengths, parameters plus results, malformed modules, unsupported signatures, missing limits and the inclusive 75% boundary.

[Entry counter tests](budget.test.mjs) exercise the installed byte count, the six section sizes, the post-allocation increment and invalid or overflowing weights. The [trace check](../scripts/README.md#dispatch-entry-counters) also requires finalized records from the same runtime.

[Foundation browser tests](foundation.test.ts) check the static game and full charter combinations, including each missing required peer. [Budget tests](budget.test.mjs) separate advisory size comparisons from node limits and exercise larger upload estimates. See [signed DEV validation](../scripts/README.md#dev-validation-and-diagnostics) for the corresponding chain checks.

[Foundation receipt fixtures](foundation.test.ts) check the amount split on partial purchases and the release height before authorization. For signed journeys and round replay see [survey checks](../scripts/README.md#survey-and-purchase-checks).

The World v4 cases in [foundation.test.ts](foundation.test.ts) check descriptor timing, optional treasury, travel manifest, survey limits, repricing and receipt evidence. [services.test.ts](services.test.ts) checks non-default stake terms and invalidated quotes. Run `node --import tsx --test test/foundation.test.ts test/services.test.ts` from `vara/`.

## Council ABI 29

Run `node --import tsx --test test/council*.test.ts` in `vara/`. [Explorer coverage](councilExplorer.test.ts) compares generated headers with [the Rust signature reader](councilExplorerAbi.ts), checks typed queries and disallows direct callback signing. [Management tests](councilManagement.test.ts) exercise rule changes, treasury, stake, voting, authorization, reply binding and recovery. [Session tests](council.test.ts) include read-only worlds and pin mismatches. See the [isolated check](../scripts/README.md#council-management-rehearsal) for on-chain verification.

[Contract metadata tests](foundation-abi.test.mjs) reject altered code IDs, lengths, method selectors, missing methods and incorrect service ordering without requiring a running node.

[Public SDK tests](publicSdk.test.ts) exercise capability expiry, role names and unsupported actions. Run npm test at the chain repository root, then follow the [package checks](../scripts/README.md#public-sdk).

The [ABI checks](foundation-abi.test.mjs) compare ABI 31 program, service and method order against the published ABI 30 manifest. [Explorer tests](councilExplorer.test.ts) compare the complete Rust inventory against the ABI 31 browser signatures, including purchase masks and five-field limits. A changed header alone does not grant access to a command.

The [foundation suite](foundation.test.ts) covers ABI 45 coordinate receipts, exact archive decoding, center binding, scheduled runtime samples and expiry,
delayed settlement, expired records and invalid surface outlets.

The council explorer checks the generated totals and five-column resource and seven-column supply views. Map tests reject unsettled delivery, conflicting totals and invalid per-cell yields. Calls with side effects are excluded from the read-only API.
