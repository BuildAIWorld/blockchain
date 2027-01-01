import { packed } from './partitionRows.js'
import { plot } from '../sdk/foundationWire.js'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ApiPromise } from '@polkadot/api'
import { TypeRegistry } from '@polkadot/types'
import { blake2AsHex } from '@polkadot/util-crypto'
import { hexToU8a, stringToU8a, u8aConcat } from '@polkadot/util'
import { deployedCode } from '../sdk/foundationHeaders.js'
import {
  selector,
  foundationAbi,
  validateFoundation,
  defaultTiming,
  specType,
  type Spec,
  type Descriptor,
  type Snapshot,
} from '../sdk/foundation.js'
import { conditionsAt, councilAt, accountsAt } from '../sdk/foundationRead.js'
import { offerAt, rulesAt } from '../sdk/foundationRules.js'
import { mapPage, mapReader } from '../sdk/foundationMap.js'
import { VARA_LOCAL } from '../sdk/config.js'
const zero = '0x' + '00'.repeat(32)
const codec = new TypeRegistry()
const api = {
  genesisHash: { toHex: () => VARA_LOCAL },
  createType: codec.createType.bind(codec),
} as unknown as ApiPromise
function fixture(n: number): Descriptor {
  const codes = deployedCode.map(({ codeId }, i) => (i < n ? codeId : zero))
  const spec: Spec = [
    VARA_LOCAL,
    blake2AsHex('nonce'),
    codes,
    blake2AsHex('project'),
    n > 7 ? [blake2AsHex('founder'), [zero, zero]] : null,
    foundationAbi(codes),
    selector(0, 'Directory.Attest').header,
    selector(1, 'Registration.Grant').header,
    defaultTiming,
    [1, Array(9).fill([0,0])],
    [4, 4, 8],
  ]
  const salt = blake2AsHex(
    u8aConcat(stringToU8a('MAW/World/v6'), codec.createType(specType, spec).toU8a()),
  )
  const actors = codes.map((c) =>
    c === zero
      ? zero
      : blake2AsHex(u8aConcat(stringToU8a('program_from_user'), hexToU8a(c), hexToU8a(salt))),
  )
  return [spec, salt, actors, (1 << n) - 1, (1 << n) - 1, [8, 1000]]
}
test('foundation binding checks immutable scope, code, activation and the entire address set', () => {
  for (const n of [6, 7, 8, 10, 11]) {
    const source = fixture(n)
    const pin = { registry: source[2][0]!, world: source[1] }
    validateFoundation(api, { ...pin, centers: [[0, 0]] }, source)
    assert.throws(() => validateFoundation(api, { ...pin, centers: [[1, 1]] }, source), /WORLD_BINDING/)
    for (const alter of [
      (x: Descriptor) => (x[0][2][1] = zero),
      (x: Descriptor) => (x[0][3] = x[2][1]!),
      (x: Descriptor) => (x[0][5] = zero),
      (x: Descriptor) => (x[1] = zero),
      (x: Descriptor) => (x[2][2] = zero),
      (x: Descriptor) => (x[0][8][5] = 0n),
      (x: Descriptor) => (x[0][8][4] += 1),
      (x: Descriptor) => x[3]--,
      (x: Descriptor) => x[4]--,
      (x: Descriptor) => (x[5][0] = 0),
    ]) {
      const changed = structuredClone(source)
      alter(changed)
      assert.throws(() => validateFoundation(api, pin, changed), /WORLD_BINDING/)
    }
  }
})
test('same selector receives differently routed replies from independent ledgers', () => {
  assert.equal(selector(3, 'Settlement.Money').header, selector(4, 'Settlement.Money').header)
  assert.deepEqual(
    [
      selector(3, 'Settlement.Money').service,
      selector(4, 'Settlement.Money').service,
      selector(5, 'Settlement.Money').service,
    ],
    [5, 11, 5],
  )
  assert.throws(() => selector(3, 'Stake.Lock' as never))
  assert.throws(() => selector(3, 'Program.New'))
})
test('hidden and undelivered plots cannot fabricate local conditions, and slots must agree', async () => {
  let surface: unknown = null
  let page: unknown = null
  let calls = 0
  const s = {
    encode: () => '',
    peers: fixture(7)[2],
    storage: async () => surface ? [packed([1])] : [],
    read: async (role: number, key: string) => {
      if (key === 'Estate.Page') return [page]
      if (key === 'WorldSky.SkyAt') return [18]
      if (key === 'WorldClimate.RegionalWeather') return [18, 2]
      if (key === 'WorldClimate.ProjectCover') {
        calls++
        return [18, 3]
      }
      throw Error(role + key)
    },
  } as unknown as Snapshot
  assert.equal(await councilAt(s), null)
  assert.equal((await conditionsAt(s, 1)).local, null)
  surface = [[0, 0, 0, 0], 1, 1, 1, false]
  assert.equal((await conditionsAt(s, 1)).deliveryPending, true)
  assert.equal(calls, 0)
  page = [0, 0, 2, 1, false]
  await assert.rejects(conditionsAt(s, 1), /WORLD_COVER/)
  assert.equal(calls, 1)
  surface = null
  await assert.rejects(conditionsAt(s, 1), /WORLD_UNREVEALED_STOCK/)
})
test('weather reuses only a validated Land page on its own finalized frame', async () => {
  let reads = 0
  let wood = 5
  const frame = (at: string) =>
    ({
      at,
      encode: (_type: string, args: unknown) => JSON.stringify(args),
      storage: async (_:number,m:number,_t:string,args:string) => m===2
        ? [3072,...Array(63).fill(0)] : JSON.parse(args).map((p:[number,number])=>packed([plot(p),0,1,0,0,[6,1]])),
      read: async (_role: number, key: string, _type: string, args: string) => {
        switch (key) {
          case 'GeographyView.Territory': return [256,400000000,2,2,[10]]
          case 'Estate.Overlay':
            reads++
            return JSON.parse(args).map((p:[number,number]) => [null,[plot(p)===10 ? wood : 1,0]])
          case 'Estate.Page':
            reads++
            return [[0,1,wood,0,false]]
          case 'WorldSky.SkyAt':
            return [18]
          case 'WorldClimate.RegionalWeather':
            return [18, 2]
          case 'WorldClimate.ProjectCover':
            return [18, 2]
          default:
            throw Error(key)
        }
      },
    }) as unknown as Snapshot
  const a = frame('a')
  await mapPage(a, 0)
  const cold = await conditionsAt(a, 10)
  assert.equal(cold.stock?.[2], 5)
  cold.stock![2] = 0
  assert.equal((await conditionsAt(a, 10)).stock?.[2], 5)
  assert.equal((await conditionsAt(a, 11)).stock?.[2], 1)
  assert.equal(reads, 1)
  await conditionsAt(a, 12)
  wood = 4
  assert.equal((await conditionsAt(frame('b'), 10)).stock?.[2], 4)
  assert.equal(reads, 3)
  const bad = frame('c')
  wood = 7
  await assert.rejects(mapPage(bad, 0), /WORLD_STOCK/)
  wood = 3
  assert.equal((await conditionsAt(bad, 10)).stock?.[2], 3)
  assert.equal(reads, 5)
})
test('payment reconciliation cannot hide a discrepancy by summing across ledgers', async () => {
  const s = {
    read: async (role: number) => [10, 0, 0, role === 4 ? 10 : role === 3 ? 11 : 9, 0, 0, 0],
  } as unknown as Snapshot
  await assert.rejects(accountsAt(s), /WORLD_MONEY/)
})

test('concurrent simulation is bounded and a rejection returns its slot', async () => {
  const { simulationQueue } = await import('../sdk/foundation.js')
  const run = simulationQueue()
  let current = 0,
    peak = 0
  const jobs = Array.from({ length: 24 }, (_, index) =>
    run(async () => {
      peak = Math.max(peak, ++current)
      await new Promise((resolve) => setTimeout(resolve, 2))
      current--
      if (index === 1) throw Error('NODE')
      return index
    }),
  )
  const values = await Promise.allSettled(jobs)
  assert.equal(values.filter((x) => x.status === 'fulfilled').length, 23)
  assert.equal(current, 0)
  assert.equal(peak, 4)
})

import { gameQuote } from '../sdk/foundationActions.js'
import { gameReceipt } from '../sdk/foundationReceipt.js'
import type { Foundation } from '../sdk/foundation.js'
import { u8aToHex } from '@polkadot/util'
const unit = 1_000_000_000_000
function ruleRows(): Record<string, unknown> {
  return {
    'Settlement.RuleStatus': [[1,0,zero,zero,[1e10,unit,unit,unit,1e8],[10000,5000,5000,5000,10000],[200,8,600,5,120,4,8]],null],
    'Settlement.RuleByVersion': [1,0,zero,zero,[1e10,unit,unit,unit,1e8],[10000,5000,5000,5000,10000],[200,8,600,5,120,4,8]],
    'Conversation.Windows': [5,120],
    'Rounds.RoundTerms': [1, 8, 4, 8, null],
    'Residents.BirthRules': [unit, Array(1).fill(0)],
    'Residents.HandoverFee': unit,
    'Residents.Handovers': [0, false, null, [], 600],
    'WorldExploration.SurveyLimits': [3, 20, 64, 8],
    'WorldExploration.Usage': [[20,64,8,1024,4096],[1,0,0,zero,[20,64,8,12,256]],null,[1,0,0,zero,[20,64,8,12,256]],0,0],
    'WorldMobility.TravelManifest': codec
      .createType('(u16,u16,u8,u16,u128,[u8;9])', [
        6,
        1,
        1,
        256,
        100_000_000,
        [10, 15, 30, 50, 30, 50, 80, 5, 15],
      ])
      .toJSON(),
  }
}
test('ABI 44 map reads full capacity, verified limits and actual ledger locks on the same frame', async () => {
  const [, world, peers] = fixture(7)
  const rows: Record<string, unknown> = {
    ...ruleRows(),
    'GeographyView.Territory': [256, 400000000, 1, 1, Array(1).fill(1)],
    'Estate.Overlay': [[null,null]],
    'GeographyView.Generated': [2, 3],
    'Estate.Totals': [1, 1, 0, [2, 3]],
    'Estate.Inventory': [0, 0, 0],
    'Residents.Census': 0,
    'Rounds.Status': [20, 1, 0, 1, 999, [], null],
    'Settlement.Money': [unit, 0, 0, 0, 0, unit, 0],
  }
  const snap = {
    owner: zero,
    world,
    peers,
    at: world,
    encode: () => '',
    storage: async (_:number,m:number) => m===2 ? [2,...Array(63).fill(0)] : [packed([1,0,1,0,0,[2,3]])],
    read: async (_: number, k: string) => rows[k],
  } as unknown as Snapshot
  const read = mapReader({ world, registry: peers[0] } as Foundation)
  const map = await read(snap, undefined, 'all')
  assert.equal(map.surveyTiming, null)
  assert.equal(map.protocol.terrain, 8)
  assert(!('wood' in map.protocol || 'ore' in map.protocol))
  assert.deepEqual(map.generated, { wood: 2, ore: 3 })
  assert.deepEqual([map.wood, map.ore], [0, 0])
  rows['Estate.Totals'] = [0, 0, 0, [0, 0]]
  await assert.rejects(read(snap), /WORLD_STOCK_PENDING/)
  rows['Estate.Totals'] = [1, 1, 0, [2, 4]]
  await assert.rejects(read(snap), /WORLD_STOCK$/)
  for (const pair of [[34, 0], [0, 21], [-1, 0], [1.5, 0], [0]]) {
    rows['GeographyView.Generated'] = pair
    rows['Estate.Totals'] = [1, 1, 0, pair]
    await assert.rejects(read(snap), /WORLD_STOCK$/)
  }
  rows['GeographyView.Generated'] = [2, 3]
  rows['Estate.Totals'] = [1, 1, 0, [2, 3]]
  const idle = rows['Rounds.Status']
  const usage = rows['WorldExploration.Usage'] as unknown[]
  rows['WorldExploration.Usage'] = [...usage.slice(0, 4), 1, 1]
  rows['Rounds.Status'] = [22, 1, 30, 1, 999, [], null]
  const active = await read(snap, undefined, 'all')
  assert.deepEqual(active.surveyTiming, {
    firstSample: 31, lastSample: 34, revealBlock: 35, expiryBlock: 43,
  })
  rows['Rounds.Status'] = idle
  rows['WorldExploration.Usage'] = usage
  assert.equal(map.active, map.cap)
  assert.equal(map.cap, 400_000_000)
  assert.equal('sale' in map.plots[0]!, false)
  const territory = rows['GeographyView.Territory']
  for (const [cap, count] of [[39_765_626_880, 1], [400_000_000, 400_000_001]]) {
    rows['GeographyView.Territory'] = [256, cap, count, 1, Array(1).fill(1)]
    await assert.rejects(read(snap, undefined, 'all'), /WORLD_RULES/)
  }
  rows['GeographyView.Territory'] = territory
  assert.equal(map.surveyLimit, 20)
  assert.equal(map.surveyAvailable, 20)
  assert.equal(map.batch, 12)
  assert.equal(map.burn, '3')
  assert.equal(map.birthShare, '0.5')
  assert.equal(map.exploreTotals[10], '0.1')
  rows['Settlement.Money'] = null
  rows['Residents.HandoverFee'] = 0
  const divergent = await read(snap, undefined, 'all')
  assert.equal(divergent.burn, undefined)
  assert.equal(divergent.handoverShare, undefined)
  assert.equal(divergent.protocol.rules.buy, BigInt(unit))
  assert.equal(divergent.protocol.rules.capabilities.handover, false)
  rows['Rounds.RoundTerms'] = [2, 9, 4, 8, 80]
  rows['Residents.BirthRules'] = [0, Array(1).fill(0)]
  rows['Residents.HandoverFee'] = 3 * unit
  rows['WorldMobility.TravelManifest'] = [6, 1, 1, 256, 0, '0x0a0f1e321e3250050f']
  const current = await read(snap, undefined, 'all')
  assert.equal(current.birthFee, '0')
  assert.equal(current.handoverFee, '3')
  assert.equal(current.protocol.rules.travel, 0n)
  assert.equal(current.protocol.rules.birthBurnBps, undefined)
  assert.deepEqual(current.buyTotals, [])
  assert.deepEqual(current.exploreTotals, [])
  rows['Residents.OfferTerms'] = [4, 1, unit]
  assert.deepEqual(await offerAt(snap, 2, 4n), { version: 1, escrow: BigInt(unit), share: '0.5' })
  await assert.rejects(offerAt(snap, 2, 5n), /QUOTE_CHANGED/)
  rows['WorldMobility.TravelManifest'] = [6, 1, 1, 256, 11, '0x0a0f1e321e3250050f']
  await assert.rejects(read(snap), /WORLD_RULES/)
  rows['WorldMobility.TravelManifest'] = ruleRows()['WorldMobility.TravelManifest']
  rows['WorldExploration.SurveyLimits'] = [2, 10, 31, 8]
  await assert.rejects(read(snap), /WORLD_RULES/)
})
test('expiry quotes respect the locked windows, including custom grace and the first eligible block', async () => {
  const owner = blake2AsHex('payer')
  const world = blake2AsHex('world')
  const rows = ruleRows()
  const snap = {
    owner, world, encode: () => '', read: async (_: number, method: string) => rows[method],
  } as unknown as Snapshot
  const client = { owner, world, target: (_: number, method: string) => ({ payload: method }) } as unknown as Foundation
  const quote = () => gameQuote(client, snap, { kind: 'expire', nonce: 1n, round: 3 })
  for (const [observation, grace] of [[4, 8], [2, 1], [7, 6]] as const) {
    rows['Rounds.RoundTerms'] = [1, 8, observation, grace, null]
    const first = 100 + observation + 1 + grace
    rows['Rounds.Status'] = [first - 1, 3, 100, 1, 0, [], null]
    await assert.rejects(quote(), /WORLD_QUOTE/)
    rows['Rounds.Status'] = [first, 3, 100, 1, 0, [], null]
    assert.equal((await quote()).payload, 'Rounds.Expire')
    rows['Rounds.Status'] = [first, 3, 0, 1, 0, [], null]
    await assert.rejects(quote(), /WORLD_QUOTE/)
  }
})

test('quotes bind literal text, rule, location, controller and expiry', async () => {
  const peers = fixture(7)[2],
    owner = blake2AsHex('payer')
  const rows: Record<string, unknown> = {
    'Residents.Controller': [owner, 1],
    'WorldMobility.Position': [45, 2, 50, null],
    'Conversation.Rate': [4, 21],
    'Rounds.Status': [26, 1, 0, 2, 0, [], null],
    ...ruleRows(),
  }
  const snap = {
    owner,
    world: peers[0],
    peers,
    at: zero,
    storage: async () => rows.cell ? [packed(rows.cell as number[])] : [],
    read: async (_r: number, k: string) => rows[k],
    encode: (type: string, input: unknown) =>
      u8aToHex(codec.createType(type, input).toU8a()).slice(2),
  } as unknown as Snapshot
  const c = {
    owner,
    world: snap.world,
    peers,
    target: (r: number, _k: string, payload: string) => ({
      program: peers[r],
      payload,
    }),
  } as unknown as Foundation
  const say = {
    kind: 'say' as const,
    token: 1,
    epoch: 1n,
    id: 45,
    revision: 2n,
    previous: 4n,
    until: 35,
    text: '0x6162',
  }
  await assert.rejects(gameQuote(c, { ...snap, owner: peers[2]! }, say), /WORLD_QUOTE/)
  await assert.rejects(
    gameQuote(c, snap, {
      kind: 'harvest',
      token: 1,
      epoch: 1n,
      id: 45,
      revision: 2n,
      nonce: 1n,
      until: 35,
      resource: 0,
      count: 11,
      remaining: 12,
    }),
    /WORLD_QUOTE/,
  )
  const gather = {
    kind: 'harvest' as const, token: 1, epoch: 1n, id: 45, revision: 0n, nonce: 1n,
    until: 35, resource: 0 as const, count: 1, remaining: 2,
  }
  const title = [-2, 1, 0, 0, 0, 0, 0, 0, 0]
  rows['Estate.Title'] = title
  const purchase = {
    kind: 'buy' as const, token: 1, epoch: 1n, nonce: 1n, revision: 2n,
    path: [45], ids: [45], priority: [0], fare: 0n, until: 35,
  }
  for (let elevation = -2; elevation <= 4; elevation++) {
    title[0] = elevation
    rows.cell = [45, 2, elevation, 27, 1, [0, 1], 0]
    await assert.rejects(gameQuote(c, snap, purchase), /WORLD_QUOTE/)
    rows.cell = [45, 1, elevation, 27, 1, [0, 1], 0]
    assert.equal((await gameQuote(c, snap, { ...purchase, priority: [1] })).value, BigInt(unit))
    rows.cell = [45, 2, elevation, 26, 1, [0, 1], 0]
    assert.equal((await gameQuote(c, snap, purchase)).value, BigInt(unit))
    await assert.rejects(gameQuote(c, snap, { ...purchase, priority: [1] }), /WORLD_QUOTE/)
  }
  title[0] = -2
  const cell = [45, 1, -2, 27]
  rows.cell = cell
  await assert.rejects(gameQuote(c, snap, gather), /WORLD_QUOTE/)
  cell[3] = 26
  assert.equal((await gameQuote(c, snap, gather)).program, peers[5])
  title[2] = 2
  title[6] = 1
  await assert.rejects(gameQuote(c, snap, gather), /WORLD_QUOTE/)
  const issued = { ...gather, revision: 1n }
  await assert.rejects(gameQuote(c, snap, issued), /WORLD_QUOTE/)
  title[4] = 1
  assert.equal((await gameQuote(c, snap, issued)).program, peers[5])
  title[5] = 4
  await assert.rejects(gameQuote(c, snap, issued), /WORLD_QUOTE/)
  const q = await gameQuote(c, snap, say)
  assert.equal(q.program, peers[6])
  assert(q.payload.endsWith('18307836313632'))
  for (const change of [
    { epoch: 2n },
    { id: 46 },
    { revision: 1n },
    { previous: 3n },
    { until: 26 },
    { text: '  ' },
  ])
    await assert.rejects(gameQuote(c, snap, { ...say, ...change }), /WORLD_QUOTE/)
  const { rules } = await rulesAt(snap)
  const trip = {
    kind: 'travel' as const,
    token: 1,
    epoch: 1n,
    revision: 2n,
    nonce: 1n,
    path: [45, 46],
    targets: [47],
    fare: 200n,
    round: 1,
    until: 35,
  }
  rows['WorldMobility.QuoteRoute'] = [46, 200]
  assert.equal((await gameQuote(c, snap, trip, rules)).value, 10_000_000_200n)
  rows['Rounds.RoundTerms'] = [1, 8, 4, 8, 32]
  await assert.rejects(gameQuote(c, snap, trip, rules), /QUOTE_CHANGED/)
  rows['Rounds.RoundTerms'] = [2, 8, 4, 8, null]
  rows['Settlement.RuleStatus'] = [[2,20,owner,owner,[1e10,unit,unit,unit,200],[10000,5000,5000,5000,10000],[200,8,600,5,120,4,8]],null]
  rows['WorldMobility.TravelManifest'] = [6, 1, 1, 256, 200, '0x0a0f1e321e3250050f']
  assert.equal((await gameQuote(c, snap, trip)).value, 10_000_000_200n)
  const move = { ...trip, targets: [] }
  await assert.rejects(gameQuote(c, snap, move, rules), /QUOTE_CHANGED/)
  assert.equal((await gameQuote(c, snap, move)).value, 200n)
  await assert.rejects(gameQuote(c, snap, { ...move, fare: 201n }), /QUOTE_CHANGED/)
  rows['WorldMobility.TravelManifest'] = [6, 1, 1, 256, 0, '0x0a0f1e321e3250050f']
  rows['WorldMobility.QuoteRoute'] = [46, 0]
  await assert.rejects(gameQuote(c, snap, { ...move, fare: 0n }), /QUOTE_CHANGED/)
  rows['Conversation.Windows'] = undefined
  await assert.rejects(gameQuote(c, snap, say), /WORLD_QUOTE/)
})
test('pending birth and closed payments are scoped to the exact payer order', async () => {
  const rows: Record<string, unknown> = { 'Birth.Pending': [7, 1, 1] }
  const snap = {
    owner: zero,
    encode: () => '',
    read: async (_r: number, k: string) => rows[k] ?? null,
  } as unknown as Snapshot
  assert.deepEqual((await gameReceipt(snap, 3, 7n)).pending, [7, 1, 1])
  assert.equal((await gameReceipt(snap, 3, 8n)).pending, null)
  rows['Settlement.Order'] = [zero, 1, '10', [zero, 2], '4', [[1, zero, '5', 0, null]]]
  await assert.rejects(gameReceipt(snap, 3, 8n), /WORLD_ORDER/)
  rows['Settlement.OrderTerms'] = [1, 2, 0, 0, [], 1, 2, zero, [0]]
  await assert.rejects(gameReceipt(snap, 3, 8n), /WORLD_ORDER_AMOUNT/)
  rows['Settlement.Order'] = [zero, 1, '10', [zero, 2], '5', [[1, zero, '5', 0, null]]]
  assert.equal((await gameReceipt(snap, 3, 8n)).payments[0]?.value, 5n)
})

import { frames, publicViews } from '../sdk/foundationViews.js'
import { orderAt } from '../sdk/foundationReceipt.js'
import { gameClient } from '../sdk/foundationGame.js'
import { createGameClient } from '../sdk/foundationWallet.js'
import type { Connection } from '../sdk/foundation.js'

test('standalone wallet fails closed without a reviewed direct build or with a different account', async () => {
  await assert.rejects(createGameClient({ environment: 'dev' }), /WORLD_UNCONFIGURED/)
  const [, world, peers] = fixture(10)
  const client = { world, peers, owner: peers[1] } as unknown as Foundation
  const connection = { owner: client.owner } as Connection
  assert.throws(
    () =>
      gameClient(
        client,
        connection,
        {
          network: 'vara',
          genesis: VARA_LOCAL,
          address: peers[2]!,
          expiresAt: Date.now() + 10000,
        },
        new WeakMap(),
      ),
    /WALLET_MISMATCH/,
  )
})

test('a static game accepts a complete charter or an explicitly unchartered seven-program world', () => {
  const open = (n: number, missing?: number) => {
    const [spec, world, peers] = fixture(n)
    if (missing !== undefined) peers[missing] = zero
    const client = {
      world,
      peers,
      charter: spec[4],
      owner: zero,
    } as unknown as Foundation
    return gameClient(client, { owner: zero } as Connection, undefined, new WeakMap())
  }
  assert.equal(typeof open(11).quoteTravel, 'function')
  assert.throws(() => open(11, 9), /WORLD_BINDING/)
  for (const n of [7, 10]) {
    assert.equal(typeof open(n).quoteSpeech, 'function')
    for (let role = 0; role < n; role++) assert.throws(() => open(n, role), /WORLD_BINDING/)
  }
  for (const n of [6, 8, 9]) assert.throws(() => open(n), /WORLD_BINDING/)
})

test('browser frames expire without substituting a newer finalized block', async () => {
  const [, world, peers] = fixture(10)
  let next = 0
  const client = {
    world,
    peers,
    owner: zero,
    encode: () => '',
    snapshot: async () => ({
      at: blake2AsHex(String(next++)),
      read: async () => [],
    }),
  } as unknown as Foundation
  const cache = frames(client)
  const first = await cache.next()
  const views = publicViews(client, cache.get)
  for (let i = 0; i < 7; i++) await cache.next()
  assert.deepEqual(await views.messages(first.at, 1), [])
  await cache.next()
  await assert.rejects(views.messages(first.at, 1), /STALE_FRAME/)
})

test('a payer and nonce shared by two ledgers cannot select a payment implicitly', async () => {
  const payer = blake2AsHex('payer')
  const snap = {
    encode: () => '',
    read: async (role: number, key: string) => {
      if (role === 4) return null
      if (key === 'Settlement.Order') return [zero, 1, '1', null, '0', []]
      if (key === 'Settlement.OrderTerms') return [1, 2, 1, 1, [1], 1, 2, zero, [0]]
      return null
    },
  } as unknown as Snapshot
  await assert.rejects(orderAt({} as Connection, snap, payer, '15'), /AMBIGUOUS_LEDGER/)
  await assert.rejects(orderAt({} as Connection, snap, payer, '015'), /NONCE/)
})

test('a refused trip has no fare or arrival and refunds its original payer in full', async () => {
  const [, world, peers] = fixture(10)
  const payer = peers[1]!
  const terms = [1, 100, 1, 0, [], 0, 0, peers[0], [0]]
  const calls: string[] = []
  const rows: Record<string, unknown> = {
    'Settlement.Order': [world, 7, '20', [world, 11], '0', [[2, payer, '20', 1, null]]],
    'Settlement.OrderTerms': terms,
  }
  const snap = {
    peers,
    encode: () => '',
    read: async (role: number, method: string) => {
      calls.push(method)
      return role === 4 ? rows[method] : null
    },
  } as unknown as Snapshot
  const lookup = () => orderAt({} as Connection, snap, payer, '2')
  for (const action of [23, 24]) {
    rows['Settlement.Receipt'] = [action, 0, 0, [], 0, 20, 1]
    calls.length = 0
    const refused = await lookup()
    assert.equal(refused?.business.refund, 20n)
    assert.equal(refused?.business.paid, 0n)
    assert.equal(refused?.payments[0]?.recipient, payer)
    assert.equal(calls.length, 7)
    assert.equal(calls.filter((x) => x === 'Settlement.Receipt').length, 1)
    for (const change of [{ 3: 1 }, { 4: [14] }, { 5: 7 }, { 1: 7 }]) {
      rows['Settlement.OrderTerms'] = Object.assign([...terms], change)
      await assert.rejects(lookup(), /TRAVEL_TERMS/)
    }
    rows['Settlement.OrderTerms'] = terms
    rows['Settlement.Receipt'] = [action, 0, 0, [], 0, 19, 1]
    await assert.rejects(lookup(), /TRAVEL_TERMS/)
  }
  rows['Settlement.OrderTerms'] = [1, 100, 1, 12, [14], 8, 8, peers[0], [0]]
  rows['Settlement.Order'] = [world, 7, '20', [world, 11], '8', [[2, payer, '12', 0, null]]]
  rows['Settlement.Receipt'] = [24, 0, 2, [], 8, 12, 1]
  const partial = await lookup()
  assert.equal(partial?.business.paid, 8n)
  assert.equal(partial?.business.refund, 12n)
  rows['Settlement.OrderTerms'] = [2, 100, 1, 12, [14], 8, 8, peers[0], [0]]
  rows['Settlement.Order'] = [world, 7, '12', [world, 11], '0', [[2, payer, '12', 0, null]]]
  rows['Settlement.Receipt'] = [24, 0, 2, [], 0, 12, 2]
  const free = await paymentAt({ ...snap, owner: payer }, { role: 4, nonce: 2n })
  assert.equal(free?.arrivedOnly, true)
  assert.equal((await lookup())?.business.refund, 12n)
})

test('a purchase only shares the price of successful cells and binds the refund to the payer', async () => {
  const [, world, peers] = fixture(7)
  const payer = peers[1]!
  const rows: Record<string, unknown> = {
    'Settlement.Order': [
      world,
      7,
      33,
      [world, 11],
      13,
      [
        [1, peers[0], 10, 0, null],
        [2, payer, 10, 0, null],
      ],
    ],
    'Settlement.OrderTerms': [1, 100, 1, 10, [11, 12, 13], 7, 100, peers[0], '0x05'],
    'Settlement.Receipt': [2, 2, 0, [11, 13], 23, 10, 1],
    'Operations.PurchaseResult': [[true, 13, 4, 11], '0x000300'],
  }
  const snap = {
    peers,
    encode: () => '',
    read: async (role: number, key: string) => (role === 5 ? rows[key] : null),
  } as unknown as Snapshot
  const read = () => orderAt({} as Connection, snap, payer, '4')
  assert.equal((await read())?.business.paid, 23n)
  for (const result of [
    [[false, 0, 0, 11], '0x000300'],
    [[true, 11, 4, 11], '0x000003'],
    [[true, 14, 4, 11], '0x000300'],
    null,
  ]) {
    rows['Operations.PurchaseResult'] = result
    await assert.rejects(read(), /PURCHASE/)
  }
})

import { paymentAt } from '../sdk/foundationMap.js'
test('an interrupted purchase before authorization exposes the original close height, never a result', async () => {
  const [, world, peers] = fixture(7)
  const snap = {
    peers,
    owner: peers[1],
    encode: () => '',
    read: async (role: number, key: string) =>
      role === 5 && key === 'Recovery.Outstanding' ? [world, [2, 1, 1, 1, 415, 10], world] : null,
  } as unknown as Snapshot
  const result = await paymentAt(snap, { role: 5, nonce: 4n })
  assert.equal(result?.releaseAt, 415)
  assert.equal(result?.state, 1)
  assert.equal(result?.purchase, undefined)
  assert.equal(result?.paid, '0')
})

test('ABI 44: ledger disagreement blocks dependent actions, actual speech and historical splits remain independent', async () => {
  const rows = ruleRows()
  const initial = rows['Settlement.RuleByVersion'] as unknown[]
  const next = [2,100,blake2AsHex('proposal'),blake2AsHex('rules'),[0,unit,unit,unit,1e8],[0,10000,0,2500,10000],[201,8,600,9,150,4,8]]
  const ledgers: Record<number, unknown> = {3:[next,null],4:[next,null],5:[initial,null]}
  rows['Rounds.RoundTerms']=[2,8, 4, 8,null]
  rows['Conversation.Windows']=[7,120]
  const snap = {
    owner:zero,encode:()=>'',read:async(role:number,key:string)=> key==='Settlement.RuleStatus'?ledgers[role]:rows[key],
  } as unknown as Snapshot
  const partial = (await rulesAt(snap)).rules
  assert.equal(partial.explore,0n)
  assert.equal(partial.buy,undefined)
  assert.equal(partial.capabilities.travel,true)
  assert.equal(partial.birthBurnBps,0)
  assert.equal(partial.speechCooldown,7)
  ledgers[5]=[next,null]
  assert.equal((await rulesAt(snap)).rules.buyBurnBps,10000)
  rows['Residents.OfferTerms']=[4,1,unit]
  assert.equal((await offerAt(snap,2,4n)).share,'0.5')
  rows['Settlement.RuleByVersion']=null
  assert.equal((await offerAt(snap,2,4n)).share,undefined)
  ledgers[4]=null
  const unavailable=(await rulesAt(snap)).rules
  assert.equal(unavailable.capabilities.travel,false)
  assert.equal(unavailable.capabilities.say,true)
})

test('limit versions, active rounds and concurrent consumption are checked independently', async () => {
  const { available, limitStatus, limitVersion } = await import('../sdk/foundationLimits.js')
  const hard = [20, 64, 8, 1024, 4096]
  const genesis = [1, 0, 0, zero, hard]
  const current = [2, 9, 21, blake2AsHex('change'), [10, 32, 4, 4, 256]]
  const pending = [3, 22, 42, blake2AsHex('restore'), hard]
  const rows = [hard, current, pending, genesis, 6, 60]
  const s = {
    read: async (_: number, name: string) => name.endsWith('Usage') ? rows : current,
    encode: () => '',
  } as unknown as Snapshot
  const status = await limitStatus(s)
  assert.equal(available(status, 22, 25, false), 4)
  assert.equal(available(status, 22, 25, true), 0)
  assert.equal(available(status, 25, 25, false), 0)
  assert.equal(status.current.values.buy, 4)
  assert.deepEqual(await limitVersion(s, 2), status.current)
  await assert.rejects(limitVersion(s, 3))
  assert.throws(() => available(status, 22, 0, false))
  assert.throws(() => available(status, 42, 50, false))
  rows[4] = 8
  assert.equal(available(await limitStatus(s), 22, 25, false), 0)
  rows[5] = 65
  await assert.rejects(limitStatus(s))
  rows[5] = 60
  rows[2] = [4, 22, 42, blake2AsHex('gap'), hard]
  await assert.rejects(limitStatus(s))
})

test('ABI 44 validation rejects an earlier release or a mismatched program', async () => {
  const { validateDeployment } = await import('../sdk/publicDeployment.js')
  const { readFileSync } = await import('node:fs')
  const pin = JSON.parse(readFileSync(new URL('../scripts/game-dev-v37-solo.json', import.meta.url), 'utf8'))
  assert.throws(() => validateDeployment(pin, 'game'), /BINDING/)
  const former = JSON.parse(readFileSync(new URL('../scripts/game-dev-v43-solo.json', import.meta.url), 'utf8'))
  for (const client of ['game', 'council'] as const)
    assert.throws(() => validateDeployment(former, client), /BINDING/)
  Object.assign(pin,JSON.parse(readFileSync(new URL('../scripts/game-dev-v44-solo.json', import.meta.url),'utf8')))
  pin.birth = blake2AsHex(u8aConcat(stringToU8a('program_from_user'),hexToU8a(pin.codes[3]),hexToU8a(pin.root.origin)))
  assert.deepEqual(validateDeployment(pin, 'game'), validateDeployment(pin, 'council'))
  for (const bad of [
    { centers: [] }, { centers: [[1, 1]] }, { centers: [[0, 0], [3, 3]] },
    { centers: [[0, 0], [524287, 0]] }, { centers: [...pin.centers, [120, 120]] },
    { partitionCode: zero }, { abi: 38 }, { abi: 31 }, { deployment: 31 }, { abi: 29 }, { deployment: 29 }, { birth: pin.root.address },
    { root: { ...pin.root, address: pin.birth } },
    { root: { ...pin.root, charter: { ...pin.root.charter, bond: [pin.birth, pin.codes[8]] } } }])
    assert.throws(() => validateDeployment({ ...pin, ...bad }, 'game'), /BINDING/)
})

test('purchase priority uses all 128 bytes and rejects extra bits and missing bytes', async () => {
  const { validPriority } = await import('../sdk/foundationLimits.js')
  assert(validPriority([255, 1], 9))
  assert(validPriority(Array(128).fill(255), 1024))
  assert(!validPriority([255, 2], 9))
  assert(!validPriority([255], 9))
  assert(!validPriority([0, 0], 8))
  assert(!validPriority(Array(129).fill(0), 1025))
})

test('ABI 44 checks the locked observation and grace windows even when both sources agree', async () => {
  const { surveyEvidence } = await import('../sdk/foundationRead.js')
  const hash = '0x' + 'ab'.repeat(32)
  const rows: Record<string, unknown> = {
    ...ruleRows(),
    'Rounds.Inputs': [0, hash, [11, 1, hash], [14, 1, hash]],
    'WorldAtlas.ClosedRound': [10, 15, 1, [], [hash, 1]],
    'WorldActivity.Summary': [3, 11, 15, 1, 0, zero, 0, 0, hash],
  }
  const s = { at: hash, encode: () => '', read: (_: number, key: string) => rows[key] } as unknown as Snapshot
  assert.deepEqual((await surveyEvidence(s, 1)).last, [14, 1, hash])
  for (const block of [14, 23]) {
    rows['WorldAtlas.ClosedRound'] = [10, block, 1, [], [hash, 1]]
    await assert.rejects(surveyEvidence(s, 1), /WORLD_SAMPLE/)
  }
  rows['WorldAtlas.ClosedRound'] = [10, 22, 1, [], [hash, 1]]
  for (const last of [null, [13, 1, hash], [14, 1, zero], [14, 2, hash]]) {
    rows['Rounds.Inputs'] = [0, hash, [11, 1, hash], last]
    await assert.rejects(surveyEvidence(s, 1), /WORLD_SAMPLE/)
  }
  rows['WorldActivity.Summary'] = [3, 11, 15, 1, 0, zero, 0, 0, null]
  rows['WorldAtlas.ClosedRound'] = [10, 23, 1, [], null]
  assert.equal((await surveyEvidence(s, 1)).closed?.[4], null)
})

test('surface 7 reports directed water and rejects a rising outlet or missing port', async () => {
  const rows: Record<string, unknown> = {
    'tiles': [[[1,0,-2], [[25,23,25,23],24,2,3,true,-2,-1024,1],
      [2,0,0], [[0,1,-1,0],6,24,[1,23]]]],
  }
  const s = { encode: () => '', storage: async () => [packed(...rows.tiles[0])] } as unknown as Snapshot
  const c = { peers: Array(11).fill('0x01'), encode: () => '' } as unknown as Foundation
  const v = publicViews(c, () => s)
  assert.deepEqual((await v.surface('head', 1))?.flow.outlet, { side: 1, levelDm: 23 })
  for (const out of [[1, 24], [2, 23], null]) {
    ;(rows['tiles'] as unknown[][])[0]![3] = [[0, 1, -1, 0], 6, 24, out]
    await assert.rejects(v.surface('head', 1), /WORLD_WATERSHED/)
  }
})

test('a compact viewport hydrates the same head, refreshes title, and never needs full pages', async () => {
  const [, world, peers] = fixture(7)
  const rows: Record<string, unknown> = {
    ...ruleRows(),
    'GeographyView.Territory': [256, 400000000, 500, 200, Array(1).fill(1)],
    'Estate.Overlay': [[[0,false,1],null]],
    'GeographyView.Generated': [2, 3],
    'Estate.Totals': [500, 1, 0, [2, 3]],
    'Estate.Inventory': [0, 0, 0],
    'Residents.Census': 0,
    'Rounds.Status': [20, 1, 0, 500, 999, [], null],
    'Settlement.Money': [unit, 0, 0, 0, 0, unit, 0],
    'bitmap': [2, ...Array(63).fill(0)],
    'tiles': [[[1, 0, 1, 0, 0, [2, 3], 15],
      [[4,4,4,4],4,0,0,false,1,0,0], [0,0,0], [[0,0,0,0],0,null,null]]],
  }
  const snap = {
    owner: zero, world, peers, at: world, encode: () => '',
    storage: async (_:number,i:number) => i===2 ? rows.bitmap : rows.tiles ? [packed(...rows.tiles[0])] : [],
    read: async (_: number, key: string) => rows[key],
  } as unknown as Snapshot
  const client = { world, registry: peers[0], peers, encode: snap.encode } as Foundation
  const read = mapReader(client)
  const view = { x: -524287, z: -524288, radius: 0 }
  const map = await read(snap, undefined, view)
  assert.equal(map.revealed, 500)
  assert.equal(map.plots.length, 1)
  assert.equal('seed' in map, false)
  assert.equal((await publicViews(client, () => snap).surface(map.at, 1))?.heightDm, 4)
  const tile = rows['tiles']
  rows['tiles'] = null
  rows['Estate.Overlay'] = [[[0,true,2],[0,3]]]
  rows['Rounds.Status'] = [21, 1, 0, 500, 999, [], null]
  const next = { ...snap, at: '0x01' as const }
  assert.equal((await read(next, undefined, view)).plots[0]!.wood, 0)
  rows['Estate.Overlay'] = []
  await assert.rejects(read(next, undefined, view), /WORLD_PAGE/)
  rows['Estate.Overlay'] = [[[0,false,1],[5,3]]]
  await assert.rejects(read(next, undefined, view), /WORLD_STOCK/)
  await assert.rejects(mapReader(client)(snap, undefined, view), /WORLD_TILES/)
  rows['tiles'] = tile
  rows['bitmap'] = [4, ...Array(63).fill(0)]
  await assert.rejects(read(snap, undefined, { ...view, x: -524286 }), /WORLD_TILES/)
})

test('activity evidence checks both pages, sources, duplicates and cutoff before returning', async () => {
  const { surveyEvidence } = await import('../sdk/foundationRead.js')
  const hash = '0x' + 'ab'.repeat(32)
  const entries = Array.from({length:33},(_,i)=> [
    i, hash, 3, blake2AsHex(String(i)), [hash,i+1], 1, 8, 9, hash,
  ])
  const rows: Record<string,unknown> = {
    'Rounds.Inputs': [0,zero,null,null],
    ...ruleRows(),
    'WorldActivity.Summary': [3,6,10,1,33,hash,0,0,null],
  }
  const s = { peers: [zero,zero,zero,zero,zero,hash], encode: (_:string,v:unknown) => JSON.stringify(v),
    read: (_:number,k:string,args:string,input:string) => {
      if(k!=='WorldActivity.Entries') return rows[k] ?? null
      const start = JSON.parse(input)[1]
      return entries.slice(start,start+32)
    } } as unknown as Snapshot
  assert.deepEqual((await surveyEvidence(s,1)).entries,entries)
  for(const [key,bad] of [[0,31],[1,zero],[2,1],[3,entries[0]![3]],[6,1],[7,10],[8,zero]] as const) {
    const last = entries[32]!
    const good = last[key]!
    last[key] = bad!
    await assert.rejects(surveyEvidence(s,1),/WORLD_ACTIVITY/)
    last[key] = good
  }
})

test('coordinate receipts separate plot positions from non-spatial serials', async () => {
  const { point, project, responseType } = await import('../sdk/foundationWire.js')
  const xy: [number, number] = [-1025, 64]
  const code = plot(xy)
  assert.deepEqual(point(code), xy)
  const key = 'Settlement.Receipt'
  const wire = responseType(key, 'Option<(u8,u8,u32,Vec<u64>,u128,u128,u32)>')
  const receipt = (kind: number, values: unknown[]) =>
    codec.createType(wire, [kind, 2, 1, values, 0, 0, 10]).toJSON()
  assert.deepEqual(project(key, receipt(1, [[xy], []])), [1, 2, 1, [code], 0, 0, 10])
  assert.deepEqual(project(key, receipt(23, [[], [7]])), [23, 2, 1, [7], 0, 0, 10])
  assert.throws(() => project(key, receipt(1, [[], [code]])), /WORLD_RECEIPT/)
  assert.throws(() => project(key, receipt(23, [[xy], []])), /WORLD_RECEIPT/)
})

test('World and Land history replay exact SCALE records and reject trailing data', async () => {
  const { archivedOrder } = await import('../sdk/foundationWire.js')
  const result = [1, 2, 3, [plot([-1, 0]), plot([0, 0])], 100, 5, 123]
  const receipt = codec.createType('(u8,u8,u32,Vec<u64>,u128,u128,u32)', result).toHex()
  for (const role of [4, 5]) {
    const bytes = receipt + (role === 4 ? '00' : '000000')
    assert.deepEqual(archivedOrder(api, role, bytes, 'Settlement.Receipt'), result)
    assert.equal(archivedOrder(api, role, bytes, 'Settlement.OrderTerms'), null)
    assert.throws(() => archivedOrder(api, role, bytes + '00', 'Settlement.Receipt'), /WORLD_ARCHIVE/)
  }
})
