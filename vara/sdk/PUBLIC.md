# My AI World Vara SDK

Use Node 24 and ESM. Version 11.0.0 uses Protocol 0.3.0, Grid 2 and terrain 8. The explicit DEV condition selects ABI 45 solo at address book revision 11. Ordinary imports have no deployment.


- `@myaiworld/vara/networks` exposes frozen network metadata and the build condition. It performs no RPC requests.
- `@myaiworld/vara/game` exposes the player client, wallet, quotes and receipts.
- `@myaiworld/vara/council` exposes inspection, capabilities and verified diagnostics. Charter actions require a selected wallet account and the relevant authority.
- `@myaiworld/vara/node` retains varaConfig, VaraReader and varaIdentity. validateDeployment checks evidence structure only. Do not use its result to select a world.

## Upgrade from 10.x

Version 11 selects a separate world. Keep prior residents, quotes and caches scoped to the previous binding. Remove calls to isBirthplace and reads of frame.habitable. All revealed plots, including water and privately owned plots, support birth. Use the revealed total for counts. Council's GeographyView.Territory now returns side, capacity, revealed and origins.

Call `await client.randomBirthplace(currentPlotId)` to get a plot code from anywhere in the world. Omit the argument for the first draw. Each revealed tile has equal weight, excluding the current one if alternatives exist. Resolve its position with worldPoint and load that viewport before showing the plot. Retry on incomplete partition delivery. This read does not reserve a tile or sign a transaction.

## Upgrade from 9.x

Rebuild the direct game and Council clients for the new registry. Keep old quotes, caches and receipts scoped to their original world. Update terrain version checks to 8. Sampling stays at 6.

Use `frame.generated.wood` and `frame.generated.ore` for cumulative generation across the world. The former `protocol.wood` and `protocol.ore` budgets were removed. The player's inventory remains in `frame.wood` and `frame.ore`. Retry `WORLD_STOCK_PENDING` at a fresh finalized block. A conflicting checkpoint fails with `WORLD_STOCK`.

Council readers use `GeographyView.Generated` in place of `Unallocated`. `Estate.Resources` returns ID, name, scale, unit and renewal flag. `Estate.Supply` returns ID, confirmed generation, ground, hand, escrow, installed and spent. The last five balances sum to confirmed generation. Raw Council u64 values are decimal strings.

## Upgrade from 7.x

Rebuild both direct entries against the same world. Preserve the 7.x binding for ABI 38. Discard pending quotes and isolate caches, receipts and profiles by registry and world. No residents, titles or stock migrate. Client construction and game methods retain their calling convention. Update terrain version checks and deployment evidence types for the ordered centers and partition code. Node validation rejects stale manifests. Ordinary imports remain unbound.

Game methods keep numeric plot codes. The SDK maps x and z to signed contract coordinates x and y. Raw Council queries follow ABI 45, including native pairs and separate target lists in receipts. Use the business views for combined partition data and historical settlement results. Missing required partition data invalidates a snapshot. Retry at a fresh finalized block.

Genesis accepts one center at the origin or two to nine ordered centers at deployment. This DEV binding uses a three-by-three grid spaced 85 cells apart. Each center and its eight neighbors count against the lifetime cap from the start. Only genesis centers may start disconnected. Player surveys extend over shared edges. The display side does not gate expansion.

## Council rule history

On a verified Council client, call `await client.ruleComparison(snapshot.hash, version)` for any positive u32 fee and timing version. This read-only method needs no wallet. Use the same finalized hash for every entry in a comparison. A missing or invalid pin fails the request. Legacy clients without this method cannot supply a comparison.

The result includes the Gear height, World, Land and Resident records, active versions, pending heights, and separate Message windows. The state is waiting, checking, active, historical, missing or conflict. Only active confirms the selected version is currently in force on all three ledgers. A version alone cannot prove a transaction's identity. Do not display a common effective value for incomplete or conflicting evidence.

Target and previous records require exact agreement. Changes are null when either record is unavailable, including version one. Each change identifies a group and zero-based index in the same order as RuleSchedule. Prices use decimal TVARA strings, burns use integer basis points and windows use Gear blocks. A zero fee or burn is valid. Unlike operating limits, these records have no scheduling height from which to derive a percentage.

## Council account selection

Public snapshots need no wallet. After an explicit connection with `client.connect(name, onAccounts)`, pass the original address from the latest account list to `await client.selectAccount(rawAddress)`. The returned string is the canonical account ID for `permissions({ s, pin: client.deployment }, id)`. Selection does not prove ownership. Use the permissions and current record to decide which actions to offer.

Selecting an account and calling `client.preview(intent)` do not request signatures. Show the signer, target, terms and fees before calling `client.submit(preview, queued)` on explicit confirmation. This path requires only signPayload. The SDK checks the current account and transaction plan before and after signing. A changed account list, disconnect, logout or new selection invalidates the previous preview. Drop obsolete results and select again from the current list. Never retry an uncertain broadcast automatically.

Legacy `client.login(rawAddress)` remains available for callers that explicitly require a ten-minute local proof via signRaw. It replaces the selection. An expired proof cannot authorize a preview or a submission.

## G1 fee and timing drafts

Use a verified Council snapshot and the proposed resident transfer lifetime in Gear blocks.

```ts
import { prepareRuleSchedule } from '@myaiworld/vara/council'

const draft = prepareRuleSchedule(snapshot, proposedWindows[2])
const refreshed = prepareRuleSchedule(latestSnapshot, proposedWindows[2], draft)
```

Keep the result in memory for one unsent draft. Pass it back when editing or retrying after a rejected signature. Reuse is scoped to one account, world and parent version. Discard the draft on a context change. Resolve uncertain submission outcomes before starting another request.

Use `draft.hash` for `intent.hash`, `draft.parent` for `rules.parent` and a reviewed height for `rules.start`. The inclusive range is `earliest` through `latest`. A null `recommended` means the range cannot fit the extra 120 blocks. Ask for a custom height in that case. Refreshing the calculation preserves the ID and leaves earlier results unchanged. Review any change to the selected height before signing.

Preparation uses Web Crypto and performs no RPC or signing. It throws on missing rule data, an existing schedule, a stale parent, invalid timing or failure to generate a nonzero ID. The SDK rechecks authority and timing at preview and submission. The ledgers enforce uniqueness on execution.

## Account addresses

Import `address` from the game, council or node entry. These synchronous helpers work offline with complete SS58 strings or 32-byte account IDs in 0x-prefixed Hex.

```ts
import { address } from '@myaiworld/vara/council'

const full = address.toSS58(walletAddress) // Vara prefix 137, also used for copying
const label = address.shorten(full) // first six and last five characters
const hex = address.toHex(full) // lowercase AccountId32
const matches = address.equals(walletAddress, hex)
```

Use `address.isValid(value)` for format checks. Invalid inputs make equality false and cause conversion and shortening to throw. The codec accepts a zero key, which Council reserves for vacant seats. Only convert known account fields. Keep program IDs, transaction and block hashes intact.

`permissions({ s, pin }, walletAddress)` accepts any supported account alias for read-only hints. Invalid or zero selections return no actions. Preserve the original extension address for signing. An address alone proves neither ownership nor authority.

## Land in ABI 45

Every revealed, unowned plot can be bought subject to arrival and priority. Use the holder, discoverer and exclusive priority deadline. From the deadline onward, any eligible resident may gather remaining stock on unsold land. Origin plots have a zero deadline. A purchase changes the title revision and ends open gathering. Check the current title and quoted stock before signing. The reveal limit is 400,000,000 across the existing coordinate domain.

## Build a local direct client

Only a dedicated local direct build should add `directCondition(environment)` from `/networks` to its bundler's default client conditions. Use `dev` for the current world. In Node use `node --conditions=myaiworld-vara-dev` for read-only game preflight. Ordinary web builds and public previews must omit the condition. Without the DEV condition both entries reject connections with WORLD_UNCONFIGURED. Browser origins are restricted to HTTP on 127.0.0.1, ports 4177 or 5173 for the game, 4178 or 5178 for Council. Test and main have network metadata only.

```ts
import { createGameClient } from '@myaiworld/vara/game'
const client = await createGameClient({ environment: 'dev' })
try {
  const frame = await client.snapshot()
  console.log(client.target.world, frame.at)
} finally {
  client.close()
}
```

## Upgrade from 2.x

The DEV binding has changed. Keep the 2.x client for the previous world. Reconnect and discard old quotes, resident identifiers and local activity when switching worlds. Match the world identifier as well as the network.

Game and Council snapshots expose `limits` on the same finalized block. Read `current.values.buy` for new purchases and `round.values.survey` for the personal limit. `remaining` counts unclaimed entries. The game also provides `surveyAvailable`, accounting for the deadline, participant limit and prior registration. Inspect `next` and call `limitVersion(at, version)` for history. Recheck the full selection before requesting a signature.

Council uses `scheduleLimits` in G1 and `proposeLimits` in G2 or G3. Supply `limits: { parent, start, values: { survey, entries, players, buy } }`. The latter goes through technical approval, voting, notice and execution. Check the matching decision in World after dispatch.

## Upgrade from 1.x

Remove application deployment files, digest checks, global injections and rehearsal profiles. Replace openWilderness with createGameClient(selection, optionalPlayer). Replace open(pin) with createCouncilClient(selection). councilTarget(selection) reports the expected target for link checks only. Use the connected client's target, deployment and snapshot for diagnostics and permissions. Do not accept addresses, RPC overrides or profiles from a link. Close clients and discard pending previews when the account or session changes. Do not resubmit unknown transactions automatically.

The released package manifest records the contract release, revision and input hashes. Verify the npm integrity and lock an exact version before rebuilding. ABI 29 and older worlds require their corresponding original clients.

Read the active order and travel bounds from the snapshot. A round can still use its opening limits. ABI 45 returns the entire purchase priority bitmap, low bit first for each group of eight targets. Earlier worlds and saved transaction previews require their original SDK.

## Terrain and round evidence

In ABI 45, use `client.surface(frame.at, plotId)` for a revealed plot.
The surface includes `drift` and `flow` with a kind, optional centre
`levelDm` and optional outlet (side and levelDm). Sides run west, east,
north, south. A null centre on a wet cell denotes a local inlet pool.

## Migrating from 8.x

Use a fresh world and new previews. Keep 8.x for the old deployment. The seven Council windows are priority, registration, handover TTL, speech cooldown, speech proof TTL, observation and grace. The last two are required in schedules. Registration and grace must be positive. Observation requires at least two blocks.

`client.evidence(frame.at, round)` returns ordered journeys, version 3 activity entries and the two runtime samples. Remove reads of `witness`. No external signature is requested. Sample source heights can coincide. The SDK checks the locked timing and shape, including archived rounds. A successful finalized draw is in `closed[4]` and its terrain seed is in `summary[8]`. A pending or expired round has no draw.

Use the game snapshot's `surveyTiming` (null when idle). For registration close H and observation k, samples run at H+1 and H+k. Settlement starts at H+k+1. Wait until `expiryBlock` before requesting a refund for an unresolved round. The default registration, observation and grace are 4, 4 and 8 Gear blocks.

## Plot addresses and map coverage

The game and Council clients expose `plotGrid`. Use `plotGrid.plotCode(x, z)` for display and `plotGrid.plotPoint(code)` for local navigation. For a shared address use `plotGrid.plotAddress({ genesis, root }, x, z)` and check it with `plotGrid.resolvePlotAddress(expectedWorld, address)`. The root is the verified registry program address. An eight-character code alone carries no world or ownership information.

In the ABI 45 reader, `client.snapshot({ x, z, radius })` selects an inclusive square. Radius is an integer from 0 to 128. Without a view the initial center is the resident or first origin, with radius 32. A snapshot with `viewport` has partial coverage. Use `revealed` for the world total. Outside minX…maxX and minZ…maxZ the plot status is unknown. A transfer quote explicitly loads all titles for the bundle. No application option can replace the compiled binding.
