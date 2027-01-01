# Vara program tooling

## ABI 44 partitioned world

Run `npm run check:foundations` against [the lock](foundation-contracts-v44.json) with Node 24 and the installed dependencies. The [driver](partition-dev.mjs) uses the built SDK transport and the existing 9944 DEV. Set WORLD_CENTERS to an ordered JSON array of 1–9 signed pairs, default [[0,0]]. Each pair must admit a full ring with pairwise Chebyshev distance at least four. WORLD_INSTANCE defaults to 1. Set `WORLD_SURVEY='[4,4,8]'` for the default registration, observation and grace periods in blocks. The check-44 journal binds the first block, centers, timing and instance. Keep the same parameters on resume.

[Survey checks](survey.mjs) recompute the journey and activity digests, draw and terrain seed. The offline [audit](partition-audit.mjs) uses the same checks with Game Core 0.10.0 to reconstruct the cells and cumulative generated amounts. For a synthetic run from vara capture the output of `STDIFF_EXPORT=1 cargo test --locked --manifest-path contracts/world/Cargo.toml --lib autonomous_full_round -- --nocapture | node scripts/survey.mjs --native`. Run `node partition-audit.mjs LOG` in the isolated replay environment with both scripts. Synthetic samples check encoding and replay only.

- Only with authorization for public DEV signing, use `node scripts/partition-dev.mjs --deploy`. It verifies programs, starts round zero, waits for self-sampling at H+1 and H+k and settlement at H+k+1, funds child creation and awaits region and Land receipts. Resume an interrupted deployment with the same parameters. A world without a birth site requires a new instance number. There is no redraw.
- `--inspect` checks finalized state. With PARTITION_REPLAY=1 capture the output in a new local log and run [partition-audit.mjs](partition-audit.mjs) with that path in an isolated environment with Game Core 0.10.0 and survey.mjs. The driver verifies archive and sample hashes. On the small isolated candidate set PARTITION_HISTORY=1 with `--inspect` to scan all 256 history buckets per coordinator at a single finalized block, verify record hashes, indexes and authority, and decode prior Land purchases. The scan reads every entry and is intended for small DEV histories.
- Authorized test modes run serially. Use separate WORLD_INSTANCE values for the single-cell `--single` and three-cell `--play` runs. Both start from the same boundary on fresh worlds with an eligible center or east-facing plain. Follow the three-cell run with `--replay` and `--walk`. A resident born at a center walks to its east edge before registering. The optional `--seam` exercise requires another eligible site near a region boundary in a different column. `--flush` retries pending ledger, region and archive deliveries. The driver also checks Positions.Pending, per-token snapshots and district pages. The driver pre-funds sixteen child deposits for Land on an independent deployment and verifies the bound vault code, generation, owner, and original rows in replay mode. Use `--compact` after a successful purchase and harvest in the isolated exercise. It sends the closed Land order and activity keys to their storage programs, compares the recovered bytes and account totals, and simulates an attempted replay. The World deposit reserve covers up to 24 additional children. Use `--world-compact` to compare finalized receipts, visits, positions, journeys and balances through eviction. After the first compaction, use `--seam-buy` once on the second resident's successful seam survey. It quotes the original path through the two boundary cells, checks the priority window, submits a single purchase with nonce 27 and verifies both vaults, the position and duplicate-value return. If interrupted after signing, check the finalized order and holdings before any further action. Repeat `--compact` and `--world-compact` for the new purchase and journey. Repeat `--inspect` for replay of the sealed rounds against archived World orders. Further regions and history buckets need additional deposits. No mode changes SDK bindings.

## ABI 43 parallel worlds

The following capture requires the historical ABI 43 release tooling and journal. For EXP-0009 use a separate verified nine-centre DEV check world, its WORLD_INSTANCE and WORLD_SURVEY=[4,4,8]. [Capture](diffusion43-run.mjs) rejects a solo deployment. Use `node scripts/diffusion43-run.mjs --inspect ROOT LABEL` before and after the run, with distinct labels. Only with test transaction authorization use `--walk ROOT Run`. After an interruption inspect the finalized state and archived receipts first. A0_NEXT must equal the next unopened round. Never repeat a settled order. New partition code is verified at the same finalized hash as the queried data.

Run the [offline audit](diffusion43-audit.mjs) with the matching ABI lock, Game Core 0.9.0 candidate and Protocol 0.3.0 in the study kit. Pass a new output JSON file and the chronological JSONL captures including the follow-up read. It checks both seeds, app messages, admission, orders, cell records, resource pools and bank transfers. It assumes authentic decoded chain observations.

## ABI 42 partitioned world

SDK 8.0.0 uses the [positions lock](foundation-contracts-v42-positions.json). Use the matching Git revision for check-42, check-42-shards, check-42-history, check-42-ledger and check-42-positions deployments. The ABI 43 driver rejects earlier journals.

## ABI 42 parallel worlds

[EXP-0009](https://github.com/BuildAIWorld/docs/blob/main/experiments/simulation/activity.md#exp-0009) uses one independent check-42-positions deployment with the nine centres at all combinations of −85, 0 and 85 in row order. Use the ABI 42 deployment procedure at its original revision on the existing 9944 Development node. Set WORLD_INSTANCE to the isolated instance number. The [driver](diffusion42-run.mjs) verifies the first block, founder, program identities, code lock and verifier. It rejects solo bindings.

Run `node scripts/diffusion42-run.mjs --inspect ROOT LABEL` from vara for read-only evidence. Only with public DEV signing authorization, use `--walk ROOT LABEL` on a fresh idle world to fund public test accounts, submit exploration and activity, relay Quicknet proofs, expire round nine and recover in round ten. The recorder creates a new `.local/terrain-42-ROOT-LABEL-chain.jsonl`. Keep all logs. The driver reads closed rounds from the archive and 46-byte terrain records from the region actors. After an interruption, inspect the finalized archive and receipts before resuming at a confirmed idle boundary with A0_NEXT set to the next round. Never repeat an already signed order.

For a completed run take a later `--inspect` observation. In the separate replication environment with the ABI 42 positions lock, Game Core 0.9.0, Protocol 0.3.0 and @noble/curves 1.9.7, use `node diffusion42-audit.mjs A0.json WALK.jsonl FOLLOW.jsonl`. Supply all consecutive walk files in order. Use `--partial` instead of the output file for interim checks. The [audit](diffusion42-audit.mjs) trusts finalized RPC responses, checks archive continuity, signed pulses, seed derivation, orders, receipts, refunds, stock and geography. Execution charges assume a single beneficiary and no other signed calls in each measured round.

## ABI 38 parallel worlds

For the existing 9944 Development chain, [activity-deploy.mjs](activity-deploy.mjs) accepts `--inspect-38` to inspect the isolated check-38 deployment and verify its role lock. An explicitly authorized `--deploy-38` uses public test accounts, an independent journal and the verified beacon checker. It leaves the solo journal and address book untouched. The other ABI modes keep their original locks and runners.

From vara with its matching built SDK, `node scripts/diffusion-run.mjs --inspect-38 <world-root> <unique-run-id>` reads finalized snapshots. The separately authorized `--walk-38` mode of the [driver](diffusion-run.mjs) funds public development accounts and signs a ten-round run with births, a journey, deliberate expiry and recovery. [Capture](activity-evidence.mjs) requires a new alphanumeric run label and writes to the exclusive terrain-38 log under .local. Stop at a non-idle boundary and examine signed evidence before any continuation. Never resubmit a completed round to recreate a log.

Run [diffusion-audit.mjs](diffusion-audit.mjs) in isolation with foundation-contracts-v38.json, Game Core 0.8.0, Protocol 0.3.0 and @noble/curves 1.9.7. Use `node diffusion-audit.mjs <unused-result.json> <walk.jsonl> <later-inspection.jsonl>` for a full replay or `--partial` as the output name for interim checks. The audit compares each permanent record, receipt and pool, checks the chronology and signatures, and assumes authentic RPC responses. Fee inference assumes no other signed transactions in the measured blocks. A withheld signature has no recorded arrival time. ABI 37 archives still require their original candidate packages, including the former sale field.

## ABI 37 local multiplayer experiment

On the existing 9944 Development chain, [deployment](activity-deploy.mjs) accepts `--inspect-37` for read-only checks. Its separately authorized `--deploy-37` installs the matching verifier and uses an independent check-37 journal. The ABI 33 flags and solo journals retain their original meaning. The binding is private to the [DEV adapter](../sdk/diffusionDev.ts).

Use an isolated build of vara with the matching Grid 2 Protocol and Game Core candidates. Keep the working directory at the local vara with its existing .local journal. Run Node on that build's [driver](diffusion-run.mjs) with `--inspect <world-root> <unique-run-id>` for a finalized read. The separately authorized `--walk` mode signs with public Development accounts, funds empty test accounts and runs one connected expansion from the first origin. It requires an idle round boundary with the expected count. Investigate any interruption before signing again. The [recorder](activity-evidence.mjs) retains transaction evidence, block events, finality notifications and snapshots. It refuses reused filenames.

Run the isolated [audit](diffusion-audit.mjs) with `<unused-result.json> <walk-chain.jsonl>` or `--partial <walk-chain.jsonl>` for interim checks. The [plotter](diffusion-plot.mjs) takes the result and an unused output prefix for two CSV files and one SVG. The replay assumes authentic finalized RPC responses. Local arrival times are observations of the client. A block's bank transfers include all work in that block.

Build Wasm, export call headers, deploy programs, and run isolated regressions. Confirm the network and whether the command writes the default manifest before running it. Keep game algorithms outside these scripts.

## Purchase capacity lab

The default profile widens the target and step limits to 1024. For a separate 4096-target boundary search use `PURCHASE_CEILING=4096 node scripts/purchase-candidate.mjs`. Both profiles use the same running DEV node. Record the directory printed for each one separately.

From `vara/`, use Node 24 and the offline foundation toolchain. [The candidate builder](purchase-candidate.mjs) exports the fixed baseline into a temporary build under `.local/`, applies fixture-only edits, checks Rust tests, peer headers and all Sails selectors, and writes the resulting modules there. This requires local Git history containing 956bf28. The synthetic land strip carries no initial resources. The candidate stores the full priority vector in the purchase record. The legacy terms field retains only its first byte. Do not use the candidate or its generated headers in a release.

Run `node scripts/purchase-candidate.mjs` first. Only with explicit deployment and workload permission, pass the printed candidate directory to `node scripts/purchase-lab.mjs DIRECTORY STEP`. Run `deploy`, `stock`, `measure`, `buy`, then `audit` in order. [The driver](purchase-lab.mjs) uses the existing local 9944 DEV with a pinned first block. It funds a test signer from the public Alice account and checks a fresh registry and eleven programs. The stock step creates one resident and delivers plots in batches. Measurement estimates do not transfer title. Buy submits real DEV orders and checks final receipts, payments, position and ownership. Audit rereads the candidate. Keep the local journal for recovery and inspect any interrupted transaction before retrying. Neither command starts a node or changes an application binding.

The default workload includes a mispriced trip, a duplicate resume and a mixed order with already sold land. After audit, `govern` exercises the default candidate's G1 limit changes and reads the blocks on both sides of activation. The wider workload brackets the RPC estimate, probes different target orders and verifies a fresh signed order. Each measurement uses an explicit capacity bound. A successful simulation alone does not prove delivery, and the lab does not run a browser route search.

To replay the wide estimates against the original finalized state, use `node scripts/purchase-lab.mjs DIRECTORY measure --recheck` while the first measurement block is retained. This mode requires an existing measurement journal and never signs or rewrites the journal. The straight route increases by one target per step. The folded route fills 4096 steps with round trips and compares even counts. An incomplete simulation is excluded.

## Isolated cost measurements

Run from `vara/` after the foundation and social builds. [coverage.mjs](coverage.mjs) assigns every current service header to a requirement and an acceptance scenario. It checks the generated SDK, including the disabled unsigned-origin registration route. The country-map programs and Extension are outside the game and Council sets.

```sh
node scripts/coverage.mjs
node scripts/genesis.mjs --smoke --isolated --measure-council > /tmp/council.log
node scripts/trace.mjs /tmp/council.log
node scripts/genesis.mjs --smoke --isolated --measure > /tmp/social.log
node scripts/trace.mjs /tmp/social.log
```

Each measurement starts a temporary Development node. Run them sequentially. They use a fresh local Pure Proxy, leave default endpoints unchanged and write public event rows prefixed with `M004 ` to standard output. The release fixture includes a two-seat charter, the bond and an unadmitted workshop. It measures deployment through initial world activation. [sample.mjs](sample.mjs) uses the social build and verifies movement, dialogue, title, resources, preparation and exploration. A single sample is a smoke check.

[measure.mjs](measure.mjs) records finalized events and reads instrumented bytes from Gear storage. On this runtime the old registry verifies a deployment salt that upload simulation cannot supply. Its rejected estimate is preserved only for the isolated reference run. [trace.mjs](trace.mjs) counts bank payouts to the network fee recipient, shows player balance differences and excludes deposits, game value and extrinsic fees. A delayed settlement must include subsequent blocks. [budget.mjs](budget.mjs) checks size, matched hot samples and the aggregate workload separately. See the [measurement protocol](https://github.com/BuildAIWorld/docs/blob/main/verification/blockchain/M004.md).

<a name="原生授权测试"></a>

## Native authorization tests

Run from the blockchain root after building the SDK. [project-node.mjs](project-node.mjs) starts a temporary node on a random port and checks the Development network and genesis hash. Use only public local identities. Announcement delay is 30 native blocks (about 90 seconds).

| Command | Coverage |
| --- | --- |
| `node vara/scripts/project-test.mjs` | [Two-of-three baseline](project-test.mjs) and [evidence checks](project-control.mjs). The original game parent also exposes `npm run vara:project:test`. |
| `npm run project:boundary -w @myaiworld/vara` | [Single-wallet creation](project-boundary.mjs), expansion and replacement by current authority without recipient acceptance, oversight and delay |
| `npm run project:restricted -w @myaiworld/vara` | [Payment and appointment](project-restricted.mjs) under restricted proxy types |

[project.mjs](project.mjs) calls [checkIncomingGroup](project-control.mjs) before planning, approving, and executing rotations. It rejects an incoming multisig with announcements or pending signatures and preserves the delay by default. Separate boundary tests exercise vetoing removal of the veto authority and recreating a group without updating the default deployment.

## Isolated worlds

Run the remaining commands from `vara/`. After the build, `node scripts/genesis.mjs --smoke --solo` always uses a fresh temporary node for one founder, an empty committee, resignation, and replacement. Append `--isolated` to other supported smoke runs to avoid the existing instance on port 9944. These tests use public DEV addresses and leave the web deployment untouched. See [v26](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v26-abi.md).

| Smoke flag | Exercise |
| --- | --- |
| `--governance` | Two-seat fixture. [governance-check.mjs](governance-check.mjs) checks the candidate, proposal text, and signatures. [succession-check.mjs](succession-check.mjs) tests incumbent approval, third-party relay, dual handover, and output succession. |
| `--withdraw` with governance | [bond-check.mjs](bond-check.mjs) waits for the full 300-block bond (about 15 minutes) and verifies withdrawal. |
| `--survey` | Refund events for both original payers and all incoming value |
| `--identity` | Transfer control to another wallet and back |
| `--registry` | Registration and surfaces. [travel-check.mjs](travel-check.mjs) exercises [v23](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v23-abi.md) route replay, stale signatures, late refunds, and full rounds with DEV signatures. |
| `--integrated` | Standard build with one genesis reservation. Register a resident before deploying the workshop. |

For the world regression, run `node scripts/contract.mjs --genesis --lifecycle`, then `npm run build`. Use [check-world-wasm.mjs](check-world-wasm.mjs) with the local node to simulate uploading three artifacts and validate instrumentation and construction. Run `node scripts/genesis.mjs --smoke` with one flag at a time in this order: `--registry`, `--survey`, `--integrated`. Never run these shared signers concurrently. See the [v25 headers](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/vara-v25-abi.md).

<a name="接口与候选构建校验"></a>

## Interface and build verification

[abi.mjs](abi.mjs) reads the archived v13–v26 Genesis and combined WorldRegistry signatures from Git history (see [legacy/world-registry-v26](../contracts/legacy/world-registry-v26/README.md) and [legacy/genesis](../contracts/legacy/genesis/README.md)). Internal handlers are outside the wire contract. Preserve argument order and compare generated headers for both builds.

1. Run `node scripts/abi-snapshot.mjs --check [directory]` from `vara/`. [abi-snapshot.mjs](abi-snapshot.mjs) extracts tables and vectors from [versioned documents](https://github.com/BuildAIWorld/docs/blob/main/development/blockchain/vara/README.md). Missing or different data fails the check. Use `--print` for review. Prose, clock notes, and standalone extension drills are excluded.
2. [abi.mjs](abi.mjs), Rust, and SDK tests share [abi.lock](abi.lock). [contract.mjs](contract.mjs) with `--genesis --check` compares five SDK headers. Omitting `--check` writes generated files. Relative `CARGO_TARGET_DIR` paths resolve from `vara/`.
3. Run `npm run check:foundations` for the combined build and [artifact check](check-foundations.mjs). It compares the lock's SHA-256 and each Wasm size and BLAKE2b-256 digest against [foundations.json](foundations.json). Investigate source, compiler, optimizer, and build settings before approving a new snapshot. Review the lock, SDK, and manifest together and retain reproducible inputs. For a DEV rebuild, reproduce each changed code ID twice before selecting the build. The manifest pins a single set of programs. Create a fresh DEV world when pins change.

[Vara](../README.md) · [Contributor instructions](../../AGENTS.md)

`withProjectNode(run, rpc)` accepts zero for a random temporary port or 9944 for the hub's isolated Web preview. It requires the child to own the requested port, checks Development and the genesis hash, and stops only its own process. The callback also receives the node child handle to abort the preview on an unexpected exit.

## Council DEV

Use Node 24, installed workspace dependencies, the pinned Gear binary and all five verified Wasm outputs from the [foundation build](../README.md#build-and-interface-checks). From `vara/`, run `npm run build` and `node scripts/genesis.mjs --council`. Leave this process running. [Council node](council-node.mjs) starts Gear on loopback port 19944 with `.local/council-chain` and reopens `.local/council.json` on restart. A different first block or mismatched program stops startup. The game deployment stays separate.

In a second terminal in `vara/`, prepare a fresh rehearsal once. The fixture funds public DEV groups and installs the workshop. The survey also creates a resident and closes a round. The extra world is optional for a single-world build.

```sh
node scripts/council-fixture.mjs --survey
node scripts/genesis.mjs --council-extra
node scripts/council-fixture.mjs --council-extra
node scripts/council-browser.mjs
```

[Browser packaging](council-browser.mjs) checks candidate code IDs before emitting `dist/council.browser.mjs` and `dist/council.worlds.json`. These are legacy diagnostics. Council consumes the published package with a separate verified pin. Do not distribute the chain directory, tools or identities. Use Council's local preview on port 4178 for `node scripts/council-chrome.mjs`. The browser rehearsal uses a restricted test login and rejects transaction signing.

[Council checks](council-check.mjs) without flags exercise the test extension and reject submission. The following explicit flags change the first world's state. Run each once, in order, on the fresh fixture. Use only the isolated public development identities.

```sh
node scripts/council-check.mjs --actions
node scripts/council-check.mjs --rotation
node scripts/council-check.mjs --offices
node scripts/council-check.mjs --veto
node scripts/council-check.mjs --revoke
node scripts/council-check.mjs --withdraw
node scripts/council-check.mjs --settle
```

Each announcement requires 30 native blocks. These scripts never accept a remote endpoint or a wallet seed. Old native state may be pruned. Keep the two public manifests paired with their original database.

## Static game

After `npm run build` in vara, run `node scripts/social-build.mjs`. The script tests the feature and compares the existing and additional service headers, then builds the isolated social profile. For this crate only it uses RUSTC_BOOTSTRAP with location and Debug details disabled to fit the DEV upload limit. Binaryen compresses the artifact. A byte-code ID mismatch stops the build. The resulting world_genesis.opt.wasm stays in the social target. Ordinary release artifacts remain under the release target. The script also builds the separate Message release, checks its code ID and compares its Presence request to the Genesis interface.

The hub's `preview:direct` uses the existing seven-program DEV installation at 127.0.0.1:9944. It installs the locked npm Vara SDK, verifies the Web deployment pin and serves the game at 4177. Stopping the preview leaves the node running. The social build above is an isolated legacy fixture.

The legacy testnet tooling requires a compatible client and one trusted JSON file for an existing testnet world. The current hub supports only the pinned DEV preview. [static-game.mjs](static-game.mjs) accepts exactly these public fields.

| Field | Required value |
| --- | --- |
| genesis | Vara testnet genesis from [config.ts](../sdk/config.ts) |
| rpc | Public WSS URL without credentials, query or fragment |
| registry, world, message, project | Distinct nonzero lower-case 32-byte hex IDs with 0x prefix for the world registry, ledger, Message program and project account |
| block, index | Positive creation block and nonnegative extrinsic index for the project account |

Use only a reviewed deployment with the same registry and birth code as foundations.json, the pinned social ledger and Message program and no optional charter. The script generates a typed pin set inside a disposable copy. Before building, it uses the browser SDK to observe two increasing finalized heights with distinct hashes. The game reader must advance and return an active world, resident data and a Message page at one snapshot. A disconnected or stalled subscription fails verification. The whole check has a 60-second deadline. Never put keys or tokens in this file. The script cannot deploy or fund a testnet world.

[message-check.mjs](message-check.mjs) belongs to the isolated two-resident legacy fixture. The current hub preview rejects MAW_DIRECT_DEMO and MAW_DIRECT_ALT. It never adds demo signers or funds wallets.

## Isolated cross-program recovery

Run `node scripts/obligations.mjs` from `vara/` with the local offline toolchain and built SDK. The harness builds the Resident and World rehearsal profiles and their Sails headers under the shared contracts target, then uses a fresh temporary node. Run it alone. It exercises directed delivery and withholding confirmations between real programs, checks duplicate requests and decisions, and verifies both project and refund balances. It also measures a fixed test action against a target-specific quota with an acknowledgement barrier. This is a transport fixture. It does not issue playable residents, land or inventory. Rehearsal addresses and test actions must never be used by the game.

## Foundation checks

To reproduce the reviewed binaries in a separate checkout on the same machine, share the original offline Cargo cache and Rust toolchain under `vara/.local/cargo` and `vara/.local/rustup` using directory symlinks. Start with an empty Cargo target directory. Rust embeds some dependency paths in Wasm, so the build resolves the cache symlink before invoking Cargo. Moving the physical cache can still change code IDs. Verify them with `npm run check:foundations` before deployment.

From `vara/`, run `node scripts/foundation-build.mjs` to build the separate registry, environment, catalog and world and inspect the generated method IDs. [foundation-check.mjs](foundation-check.mjs) starts a temporary Development node, checks upload simulation for each program, uploads all four, validates the first geography and catalog reads, then checks that two absent mandatory programs block activation. It never writes an endpoint. It requires the SDK build and local offline Rust and Gear installations.

The foundation build also compiles Resident, World movement and Message, validates their peer requests against generated Sails headers, and checks the deployment byte limit after Binaryen optimization. The negative activation test deliberately omits Resident, Land and optional roles. Use the pinned baseline checkout for the historical social workload.

[foundation-deploy.mjs](foundation-deploy.mjs) preflights all selected constructors, checks the network, validates acknowledgments and reconciles 108 starting parcels. [foundation-game.mjs](foundation-game.mjs) exercises the seven game programs on a temporary Development node. Run from vara after the SDK build. The pre-split ABI tests use the local Git object 6852d7b as an immutable comparison input. Only that historical checkout supports the five-program and social reference build commands.

[foundation-abi.mjs](foundation-abi.mjs) checks eleven optimized binaries, service order and Sails headers against [the ABI 44 release manifest](foundation-contracts-v44.json). It also checks peer selectors and region code. The contract tests isolate the GeographyView and Estate changes from the published ABI 43 SDK. Run `npm run check:foundations` to compare. To review a change, run `node scripts/foundation-abi.mjs --candidate` and inspect stdout separately. Neither command rewrites the baseline or SDK. The earlier five-program reference requires the archived revision.

Run `node scripts/foundation-council.mjs` after the SDK build for a disposable ten-program charter, notice, decision delivery, duplicate manufacturing and revocation. [Succession checks](foundation-succession.mjs) exercise resident voting, the finite production book and withdrawal after maturity. The test waits for actual Gear blocks. It never writes a default deployment.

## Isolated cost comparisons

After `npm run build` in vara, run `node scripts/foundation-game.mjs` for one-use authorization on a disposable seven-program workload, including handovers and release. Each ordinary signed action is compared against the SDK payload, recipient and amount before sending. Extract the JSON following each `M004 ` prefix and pass the resulting JSONL file to `node scripts/trace.mjs`. Unreconciled balances are reported separately. [Budget checks](budget.mjs) require 100 distinct worlds, 100 complete startups and two distinct issues per world for the full workload. A short trace cannot establish the workload budget.

### Single-resident commute

Use Node 24.18, the local Gear tools and the four reviewed social artifacts from blockchain commit `6852d7b` in the reference fixture paths. Run the SDK build from vara. Run these commands sequentially on the same machine. The runner uses disposable Development chains and keeps all 105 transactions per chain.

```sh
node scripts/genesis.mjs --smoke --isolated --measure-move > /tmp/social-move.log
node scripts/foundation-game.mjs --measure-move > /tmp/world-move.log
node scripts/commute-report.mjs /tmp/social-move.log /tmp/world-move.log
```

[The driver](commute.mjs) selects the first origin in manifest order with the same one-step fare in both directions. It submits one signed action per block after the previous inclusion and validates each finalized position, journey and receipt. An unsuccessful action invalidates the run. [The report](commute-report.mjs) accepts raw logs or extracted JSONL, checks code IDs, signers, routing, state changes, fees and replies, and drops only the first five of each 35 for percentiles. A false `withinMoveTail` blocks the release. A true value only covers this route and load. The timing starts at submission, after simulation.

## Foundation clients

Use one local DEV on 9944. [Legacy harnesses](project-node.mjs) and [legacy Council](council-node.mjs) refuse to start alongside it. Do not run them for the current SDK. [Browser verification](foundation-clients.mjs) checks the reviewed Release, Web reconnect, a refused wallet request and fixed versus live Council access. Start the corresponding Web and Council previews first and use `node scripts/foundation-clients.mjs --running`, or run without the flag to serve the two installed builds. No custom pins or separate rehearsal nodes are supported. Use [SDK smoke checks](#public-sdk) for a same-block comparison without a browser.

[Read diagnostics](foundation-reads.mjs) use one verified, open connection. They report provider requests minus cache hits and the change in the provider receive counter for each view at the same hash. Compare detail after map loading with a fresh snapshot of the same hash. Both must give identical weather and terrain. Report any change in requests and bytes separately from the equality check. These figures exclude installation, connection setup and full browser traffic.

The client check rejects mismatched network, first block, world and retired directory pins via the game SDK and the Council browser bundle. It also tries an empty game directory, a short Council code list and an incorrect governance code. The retired address is a negative test input only.

### Fault recovery

Run `npm run build` then `node scripts/foundation-restart.mjs` from vara with the local Rust and Gear tools and Node 24.4 or later. The script uses the seven game programs, two loopback processes in sequence and one temporary database. It does not connect to the persistent world. [The node helper](project-node.mjs) waits for process exit before reopening or disposing of the database.

The check deliberately limits Gas for one purchase on this runtime. It requires the authorization lock and the matching outstanding request before shutdown. An immediate rejection or a successful purchase fails the fixture. After restart it checks the same first block, resolves the request after expiry and verifies recipient credits. Further batches compete for a title and finite stock, repeat stock delivery and submit an outdated movement revision. The output includes the injected failure. Exclude it from normal latency samples.

### Deployment source inventory

From vara, run `node scripts/foundation-lines.mjs` with the local offline toolchain. The [inventory](foundation-lines.mjs) rebuilds the ten ordinary artifacts, checks the SDK metadata and prints JSON to stdout. It follows the entry file, direct modules, path attributes and includes using this repository's rustfmt layout. It cross-checks the compiler dependencies. The Registry example also lists the package library in Cargo dependencies, so the report shows unused entries separately.

Counts include comments and blank lines. Each program lists active program and shared lines, tests, excluded inline probes, separate files and compiler and optimized bytes. Root helpers are counted once per consuming program and once across the repository. This describes source dependencies before dead-code elimination. Do not convert line counts to Wasm bytes. Update the parser and fixtures when changing conditional compilation or module layout.

### Persistent pages and per-dispatch Gas

With the reviewed SDK built and a local ten-program browser pin, run `node scripts/foundation-pages.mjs` from vara. It uses the pinned Development chain and one finalized hash. Each active program contributes its current memory infix, page numbers, encoded value sizes and digests. No page contents are saved. These figures exclude keys, trie overhead, allocator metadata outside the memory pages and queues.

For the signed diagnostic, use a separate disposable node with the software and local tools required by the [game comparisons](#isolated-cost-comparisons). From vara run

```sh
node scripts/foundation-dispatch.mjs > /tmp/game-actions.log 2> /tmp/gear-execution.log
node scripts/dispatch-report.mjs /tmp/game-actions.log /tmp/gear-execution.log > /tmp/dispatch.jsonl
node scripts/dispatch-report.mjs /tmp/dispatch.jsonl
```

Only the first command starts a node. Its local stderr contains verbose diagnostics. Keep it private. The second command selects the sealed blocks that match finalized transaction hashes and the follow-up round, checks ordinary code IDs and emits public data for offline replay. The last command checks Gas against Gear Bank payments, counts every dispatch including resumed execution and automatic replies, and compares page digests between observations. The `entry` field is the difference between the smaller of queue Gas limit and allowance and the initial Wasm Gas counter. It is already included in the dispatch cost. The runtime's accessed page list and the persistent page differences are distinct measurements.

The parser is specific to Gear 2.2.1 on this Development chain. It preserves zero-budget failed replies to credited user payments and the round timer, and rejects unexplained failures. Outstanding funds on handover offers include delayed expiry work beyond this short run. This trace cannot measure the lifetime handover cost or wall-clock performance with tracing disabled.

### Travel history and offer expiry

Use the [ten-program diagnostic](#persistent-pages-and-per-dispatch-gas) with `--through-expiry` for a longer run. It requires a disposable Development node for about 36 minutes at normal block speed. It signs 105 more moves after A hands over to B and B returns control to A. These moves start at position revision 2 and control version 3. Keep them separate from fresh-world cost comparisons.

```sh
node scripts/foundation-dispatch.mjs --through-expiry > /tmp/long-game.log 2> /tmp/long-gear.log
node scripts/history-report.mjs /tmp/long-game.log /tmp/long-gear.log > /tmp/history.jsonl
node scripts/history-report.mjs /tmp/history.jsonl
```

[The history report](history-report.mjs) joins callbacks by finalized hash and sorts moves by business number before comparing pages. It includes warmups in the page history and excludes them from per-round percentiles. Both expiry tasks must match the original handover message, deadline and payer. Compare each reserve against the final Gear Bank charge and unused value returned to the original signer. The Resident expiry reply must execute within the remaining timer budget. Record zero-budget automatic reply failures separately for the World timer and native transfers. Full local logs stay outside the repository.

The history runner also checks lazy-page signals for each move on DEV runtime 20200. The parser discards machine addresses and retains relative page numbers. The processor's page list must match pages signalled for writing. Count read-only faults separately. Gear's signal write and write-after-read rates already include upload charges. Storage reads, host calls and other costs remain in the residual. The four dispatches for Resident and the two World replies are summed per transaction before ranking.

### Isolated stack boundary

Use [stack-boundary.mjs](stack-boundary.mjs) only through the temporary ten-program diagnostic. The source builds must match the reviewed metadata before this diagnostic can add the Gear stack marker to World and Resident in memory. It checks global zero, all data segments, the two derived code IDs and the node's one-page stack boundary. Each changed artifact gains one global export. The node strips this export during instrumentation. Persistent deployment rejects these candidates. The ordinary SDK pins stay unchanged, so the temporary fixture uses contract headers directly.

```sh
node scripts/foundation-dispatch.mjs --stack-expiry > /tmp/stack-game.log 2> /tmp/stack-gear.log
node scripts/history-report.mjs --stack /tmp/stack-game.log /tmp/stack-gear.log > /tmp/stack.jsonl
node scripts/history-report.mjs --stack /tmp/stack.jsonl
node scripts/history-report.mjs --compare-stack /tmp/history.jsonl /tmp/stack.jsonl
```

The temporary node restarts after the 105th commute and retains the pending expiry timers. Verify the same ten memory snapshots on both sides of the restart and compare position after the last move, restart and expiry. The report rejects stack pages persisted by either changed program, a missing page 5, or a mismatch in the loaded program set. Use the ordinary history command separately for comparison. Keep both complete node logs private.

### Pinned DEV deployment limits

After `npm run build` and `npm run check:foundations`, run `node scripts/foundation-limits.mjs` from vara. [This read-only check](foundation-limits.mjs) requires the pinned local DEV instance. It verifies all ten raw artifacts against the SDK and their active code IDs on one finalized head. In Gear 2.2.1 the input data segment count and maximum sum of parameters and results per function type come from the raw module. Type section payload length and program length come from the instrumented module. Each value must fit the corresponding node limit. The aboveReference list reports values above 75% for review. The parser handles the integer signatures used by these programs. Static pages do not measure peak memory, stack usage or call depth.

### Dispatch entry counters

[The DEV limit reader](foundation-limits.mjs) captures the runtime hash, storage weights and instantiated section sizes on one finalized head. Replay [entry counters](entry-report.mjs) after building the ordinary SDK. Provide the short dispatch trace, the ordinary and stack history traces, then the social baseline in that order.

```sh
node scripts/foundation-limits.mjs > /tmp/limits.json
node scripts/entry-report.mjs /tmp/limits.json /tmp/dispatch.jsonl /tmp/history.jsonl /tmp/stack.jsonl /tmp/social-moves.jsonl
```

The diagnostic first checks the action traces, expiry accounting and reference signatures. It compares each observed entry difference against three read weights, the instrumented byte charge and six section charges. In these histories, after the first write outside static memory, an additional read plus allocation weight applies on subsequent entries to that program. This is a fit to the recorded traces. The stack comparison tests the same size model against separate code IDs. Five zero-budget replies per trace fail before entry. Entry and lazy-page charges are already included in the observed payment.

## Registry entry points

The [package library](../contracts/world-registry/src/lib.rs) shares Directory and Admission with [the deployment target](../contracts/world-registry/src/entry.rs). Use the foundation build for the reviewed deployable artifact. It reads the ordinary headers example. [Source inventory](foundation-lines.mjs) checks the release dependencies against the active module tree and the small library wrapper.

## DEV validation and diagnostics

[Size and Gas helpers](budget.mjs) distinguish project comparisons from runtime errors. A raw build of 200,000 bytes or more prints its size relative to the 220,000 reference. The node determines installation limits. [Deployment](foundation-deploy.mjs) checks every simulation, ABI commitment, initialized program and installed code length. The upload allocation keeps the ordinary 50 billion Gas where possible and can rise to the simulated requirement within the actual block limit. Invalid estimates and oversized installed code fail. The pre-split registry salt exception is restricted to the old reference measurement. Cost differences alone cannot authorize changing a program.

After building the SDK, use a separate loopback DEV for each run from vara.

```sh
node scripts/foundation-interleave.mjs > /tmp/maw-interleave.log
sed -n 's/^M004 //p' /tmp/maw-interleave.log > /tmp/maw-interleave.jsonl
node scripts/interleave-report.mjs /tmp/maw-interleave.jsonl
node scripts/foundation-game.mjs
```

[The ten-program fixture](foundation-interleave.mjs) uses disposable signers for 33 residents, duplicate cursors, concurrent moves, handover and a deliberately restricted travel request. It restarts the same temporary database, reopens two finalized frames, closes the request twice after expiry and moves again. [Offline verification](interleave-report.mjs) checks the committed addresses, decoded inputs, replies, histories, locks, orders, payment events and recovered credit. A different interruption point requires investigation. Inclusion alone cannot prove the expected state. [The seven-program fixture](foundation-game.mjs) checks the unchartered static game with the same SDK after handover. It must not expose staking or workshop actions.

## Survey and purchase checks

Run from vara after building the SDK. [Survey](foundation-survey.mjs) starts a disposable local node and deploys seven game programs. Four public DEV signers open a strip, submit twelve 30-cell rounds and contest two targets in a full 32-entry round. Do not point this fixture at a shared world. Use the matching historical revision for this fixture. Current replay uses the [partition audit](#abi-44-partitioned-world).

Use [fault recovery](#fault-recovery) for a separate interrupted order. Run `npm run foundation:clients -- --running` against the hub preview at 4177 and matching DEV at 9944 for browser reconnection, balance and refusal checks. This mode leaves both running.

## Council management rehearsal

The standalone launcher and application pin generator have been retired. Use the shared world for read-only inspection. Historical signed and disposable exercises here are outside the current SDK checks. Do not run them or redirect them to the shared chain.

## Contract release

For ABI 44 on the existing 9944 DEV, verify the foundation lock and child code first. Set WORLD_SURVEY as above. Set WORLD_CENTERS to the ordered JSON array used for this deployment. Only with explicit founder authorization run `node scripts/contract-release.mjs --deploy-solo FOUNDER_ADDRESS`. It checks the protected local signer and the single-founder proxy, persists the solo-44 journal, creates and activates the programs, checks the initial rings and funds the partition reserves. A journal with an unresolved Pure creation requires finalized event inspection. Never start a second creation to resume.

Run `node scripts/contract-evidence.mjs --solo` while the activation state is available to reconcile signed uploads or batched creates with the finalized descriptor and charter. Keep the original evidence before pruning. Run `PARTITION_REPLAY=1 node scripts/partition-dev.mjs --inspect-solo` to verify the current child programs, holdings and genesis evidence. Explicit centers and timing must match the journal. Both read-only modes verify the candidate journal against the ABI 44 build lock and all eleven derived program addresses. Only published bindings use [sdk-pins](#public-sdk). The shared reader requires an explicit routing table, including for isolated historical workloads. Keep journals private. Historical release drivers remain available at their matching tags.

## Public SDK

[The installed type sample](sdk-types.mts) checks the five account helpers across all business entries and the Council rule preparation, account selection and version comparison interfaces. [The DEV smoke check](sdk-smoke.mjs) compares Council permissions for the founder in Hex and Vara SS58 at the same finalized block. It compares the active fee version across the three ledgers, checks the rule notice and, when G1 scheduling is available, verifies the height range and draft ID reuse without signing.

From vara, run `npm run build` and `node scripts/sdk-bindings.mjs`. [Release input](game-dev-v44-solo.json) is the public contract Release attachment. [Pin verification](sdk-pins.mjs) checks its bytes and the reviewed manifest against independently recorded digests. With private local evidence, run `node scripts/sdk-pins.mjs RELEASE_EVIDENCE VERIFIED_GAME_JOURNAL`. Only the allowlisted public fields enter the direct exports. No journal is needed for clean builds.

Run `node scripts/sdk-package.mjs` and pack the printed directory. In a separate empty ESM project, install the archive, copy [sdk-types.mts](sdk-types.mts) and [sdk-smoke.mjs](sdk-smoke.mjs), check types with strict NodeNext and ES2023, and run the types sample with and without `--conditions=myaiworld-vara-dev`. Run `node --conditions=myaiworld-vara-dev sdk-smoke.mjs` against the already running 9944. Repeat with the verified registry version. This checks the nine ordered centers and all 81 starting plots in a radius-86 viewport, compares terrain, generation and resource balances across both clients at a single finalized block and verifies the initial solo roles, 1/1 delayed finance, limit history and rejection of selection without a wallet and preview without an account.

[Trusted publishing](../../.github/workflows/README.md#trusted-publishing) packs the generated public SDK directory. SDK tags are independent of contract tags and the private tooling version.

## Quicknet

Historical ABI 42 uses the matching verifier through the [partitioned world driver](#abi-42-partitioned-world). The historical standalone [beacon installer](beacon.mjs) runs with `--install-dev` and requires the original binary. On the shared
9944 DEV it checks or installs the stateless verifier with Alice and simulates
a known valid and invalid pulse. The World bytecode commits to its derived
address. Build and review all artifacts before deploying a world.

Run `node scripts/relay.mjs --solo` from vara alongside DEV to deliver the
fixed public pulse to the solo world. Use `--check` for the separate workload
journal. Only public DEV accounts submit. No player key is required. Use one
process per world. It checks the first block, target, verifier, sample schedule
and gas, and requests the exact round over HTTPS. The program verifies the
signature on chain. A local clock never supplies randomness. Delivery depends
on timely blocks, a sufficiently long settlement window and access to drand.
A missed deadline leaves the original expiry/refund path available. Restarting
a relay cannot substitute a later pulse.

The local public test URIs are `//WorldDev//Quicknet//Check` and
`//WorldDev//Quicknet//Solo`. Fund the corresponding account with DEV tokens
before startup. The relay refuses to start below 100 TVARA and never
replenishes the balance automatically. It submits expiry only after the
locked window. To audit a finalized world run
`node scripts/round-audit.mjs --check` or `--solo`. The round audit uses check-37 or solo-38, reconstructs journey and accepted activity digests and both seeds, and rechecks
stored signatures through read-only Gear simulations, round digests,
unique activity and time bounds. It also tests a mismatched signature round
and a direct unauthorized callback on the first successful round.

Historical ABI 32 checkout only. For a new, idle ABI 32 solo DEV world with its relay running, the authorized
workload `node scripts/terrain-walk.mjs --solo WORLD_ORIGIN` creates five
public test residents, funds their DEV accounts from Alice and explores
out to radius eight at the first origin. This changes the actual DEV
ledger. The scout goes first, four arms extend by connected strips and a
separate trip supplies an activity sample. Inputs specify cells and
directions only. The script checks receipts and counts after each round,
and stops on inconsistent progress. Use the round audit for the finalized
proofs. Keep the older capacity workload on its separate test world.

## Coordinate queries and STDiff

[ABI 37](foundation-contracts-v37.json) uses WorldTiles.Cells at service 3 and WorldAtlas.ClosedRound for draw evidence. [ABI 36](foundation-contracts-v36.json) is the previous build lock. Current solo commands use [ABI 43](#contract-release). The historical check-37 audit reads the separate multiplayer journal.

Set `STDIFF_ARCHIVE` to the isolated source root extracted from the ABI 36 archive, containing contracts/world and contracts/shared. Run `node scripts/stdiff-replay.mjs .local/terrain-33-*-A-chain.jsonl .local/terrain-33-*-B-chain.jsonl .local/terrain-33-*-C-chain.jsonl` from vara with the three EXP-0006 captures for one world, the installed dependencies and the local offline Rust toolchain. [The driver](stdiff-replay.mjs) calls the ABI 33 evidence verifier, then runs the archived native World replay with the archived samples, travel and activity entries, proofs and original claims. Rust independently derives the two seeds and checks each settlement receipt. The relay timestamp is unavailable, so the test uses the earliest allowed pulse timestamp and the actual block height. It checks samples, allocation pools, persisted surfaces, stock at reveal, winners, expiry, coordinates and the geographical inputs to climate observations. The archived weather replies are checked at the original heights. This does not run a new chain, submit a transaction or render a client.

## Activity test world

The [ABI 33 lock](foundation-contracts-v33.json) is for the existing local Development node only. The [ABI comparison](foundation-abi.mjs) pins every earlier method header and service position. [Build checks](foundation-build.mjs) also verify the peer receiver header. The historical capacity check uses the ABI 32 lock. Build that revision from its original checkout. No script here updates SDK pins.

From vara, `node scripts/activity-deploy.mjs --inspect` verifies the saved test manifest, eleven active programs, verifier and installed sizes. The separately authorized `--deploy` form signs with public test accounts, writes the isolated check-33 journal and reuses the verifier. [Binding evidence](activity-binding.mjs) takes a finalized deployment log and an unused output filename. Capture it before the node prunes old state.

[Scenario driver](activity-run.mjs) takes the full test root, unique alphanumeric run ID and inclusive first and last rounds. Signing requires explicit authorization. Only start 0 through 12 on an unused world and 13 through 13 after the preceding rounds. The driver funds isolated DEV accounts, submits orders and relays the specified pulse except on expiry. It preserves failed attempts. Never repeat a completed interval. The first run records the preflight baseline. [Evidence](activity-evidence.mjs) also accepts just root and run ID for a read-only follow-up. [Storage](activity-storage.mjs) accepts chronological chain JSONL filenames and saves finalized page payload hashes. Supply all earlier runs too so the installation snapshot can be reused.

Offline with Node 24 and the repository lock installed, pass the chronological files to `node scripts/activity-audit.mjs <unused-output.json> <files...>` and `node scripts/activity-cases.mjs <files...>`. The [audit](activity-audit.mjs) decodes saved SCALE replies, checks final receipts, travel, new activity, refund transfers, Quicknet signatures using the locked @noble/curves package, both draw domains and terrain vectors. [Cases](activity-cases.mjs) checks the full schedule, the later snapshot and rejection of altered evidence. These checks assume the archived finalized blocks are authentic. They do not verify consensus or infer independent entropy from source heights.
