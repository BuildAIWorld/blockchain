import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { TypeRegistry } from '@polkadot/types'
import { u8aToHex } from '@polkadot/util'
import { signatures } from '../sdk/councilExplorerAbi.js'
import { explorer } from '../sdk/councilExplorer.js'
import { deployedCode } from '../sdk/foundationHeaders.js'
import { VARA_LOCAL } from '../sdk/config.js'
import type { Foundation } from '../sdk/foundation.js'
import { renderAbi, rustInventory } from './councilExplorerAbi.js'

const registry = new TypeRegistry()
const hash = '0x' + 'ab'.repeat(32)
const encode = (type: string, value: unknown) =>
  u8aToHex(registry.createType(type, value).toU8a()).slice(2)
function fixture(missing = -1) {
  const peers = deployedCode.map((_, i) => (i === missing ? '0x' + '00'.repeat(32) : hash))
  const calls: string[] = []
  let snapshots = 0
  const client = {
    peers,
    registry: hash,
    encode,
    async snapshot(at: string) {
      snapshots++
      assert.equal(at, hash)
      return {
        at,
        peers,
        async read(role: number, method: string, output: string, args: string) {
          assert.ok(Object.hasOwn(deployedCode[role]!.headers, method))
          calls.push(args)
          const sample =
            method === 'Vault.Summary' ? [hash, 2n ** 127n, 0, 0, 0, 0, 0, 0] : undefined
          const bytes = registry.createType(output, sample).toU8a()
          return registry.createType(output, bytes).toJSON()
        },
      }
    },
  }
  return { ...explorer(client as unknown as Foundation), calls, snapshots: () => snapshots }
}

// Apply only reviewed field changes to the published signatures. Opaque archives
// and authenticated messages between programs retain the canonical grid key.
function coordinates(method: string, input: readonly string[]) {
  let [args, result] = input as [string, string]
  const point = '(i32,i32)'
  switch (method) {
    case 'Placement.Prepare': case 'Neighborhood.Presence':
      args = args.replace('plot: Id', 'plot: CoordinateKey')
      break
    case 'WorldSky.SkyAt': case 'WorldClimate.ProjectCover': case 'WorldClimate.RegionalWeather':
      args = args.replace('plot: u64', 'plot: coordinates::Point')
      break
    case 'Birth.Apply': args = args.replace('tile: Id', 'tile: Point'); break
    case 'Residents.Resident': case 'Residents.TokenMetadata': case 'ResidentIdentity.BirthOf':
      result = result.replace('u64,u64,u32,u64,H256,Text', 'u64,' + point + ',u32,u64,H256,Text')
      break
    case 'Settlement.OrderTerms': case 'GeographyView.Territory': case 'Rounds.Status': case 'Partitions.Manifest':
      result = result.replaceAll('Vec<u64>', 'Vec<' + point + '>')
      break
    case 'Settlement.Receipt':
      result = result.replace('Vec<u64>', '(Vec<' + point + '>,Vec<u64>)')
      break
    case 'WorldGrid.Locate': args = 'plot: Point'; break
    case 'GeographyView.Page': case 'WorldMobility.QuoteRoute':
      args = args.replace('start: u64', 'start: Point')
      result = result.replace('u64', point)
      break
    case 'WorldMobility.Move': case 'WorldExploration.Register': case 'WorldExploration.MoveAndRegister':
      args = args.replace('origin: (u64,', 'origin: (Point,').replace('Vec<u64>', 'Vec<Point>')
      break
    case 'WorldMobility.Position': result = result.replace('u64', point); break
    case 'WorldMobility.Journey':
      result = result.replace('(u64,u64),u64,', '((i32,i32),u64),(i32,i32),')
      break
    case 'WorldExploration.Exploration':
      result = result.replace('u64,u64,u64,', 'u64,u64,(i32,i32),').replace('Vec<(u64,', 'Vec<((i32,i32),')
      break
    case 'Rounds.Activity': result = result.replace('u64,u128', '(i32,i32),u128'); break
    case 'Neighborhood.District':
      args = args.replace('z: i32', 'y: i32')
      result = result.replace('Vec<(u64,u64,', 'Vec<(u64,(i32,i32),')
      break
    case 'Conversation.Messages':
      args = args.replace('plot: u64', 'plot: Point')
      result = result.replace('Vec<(u64,u64,', 'Vec<(u64,(i32,i32),')
      break
    case 'Conversation.Say': args = args.replace('(u64, u64, u64,', '(u64, u64, Point,'); break
    case 'Distribution.Deliver': case 'Estate.Page': case 'Operations.Buy':
      args = args.replace('ids: Vec<Id>', 'plots: Vec<Point>').replace('ride: ((u64,', 'ride: ((Point,')
      break
    case 'Operations.Harvest': case 'Operations.PrepareLand': case 'Delivery.Receipt': case 'Estate.Title':
      args = args.replace('id: Id', 'plot: Point')
      break
    case 'Operations.PurchaseResult': result = result.replace('bool,u64,', 'bool,Option<(i32,i32)>,'); break
  }
  return [args, result]
}

test('ABI 38 SDK stays pinned across partition and coordinate changes', () => {
  const current = rustInventory()
  const lock = JSON.parse(readFileSync(new URL('../scripts/foundation-contracts-v38.json', import.meta.url), 'utf8'))
  const next = JSON.parse(readFileSync(new URL('../scripts/foundation-contracts-v39.json', import.meta.url), 'utf8'))
  const xy = JSON.parse(readFileSync(new URL('../scripts/foundation-contracts-v40.json', import.meta.url), 'utf8'))
  for (const [i, program] of next.entries()) {
    assert.deepEqual(xy[i].services, program.services)
    assert.deepEqual(Object.keys(xy[i].headers), Object.keys(program.headers))
  }
  const keys = new Set<string>(next.flatMap((program: typeof deployedCode[number]) => Object.keys(program.headers)))
  const added = new Map([
    ['Partitions.Archive', ['round: u32', '']],
    ['Partitions.Flush', ['scope: u32', '']],
    ['Partitions.Manifest', ['', '(u16,Digest32,Vec<u64>,u32,u32,u32,Digest32)']],
    ['Partitions.Route', ['scope: u32', 'Option<H256>']],
    ['Delivery.Allocation', ['', '(u64,u64)']],
    ['WorldMobility.QuoteRoute', ['start: u64, route: (u16, Vec<u8>)', '']],
  ])
  const domains = JSON.parse(readFileSync(new URL('../scripts/foundation-contracts-v42-positions.json', import.meta.url), 'utf8'))
  assert.deepEqual(new Set(domains.flatMap((p: typeof deployedCode[number]) => Object.keys(p.headers))),new Set(current.keys()))
  assert.deepEqual(current.get('Distribution.Facts'), ['ids: Vec<u64>', ''])
  assert.deepEqual(current.get('Estate.Overlay'), ['plots: Vec<Point>', ''])
  assert.deepEqual(current.get('Positions.Flush'), ['token: u64', ''])
  assert.deepEqual(current.get('Positions.Pending'), ['', '(u32,Vec<u64>)'])
  assert.deepEqual(current.get('Positions.Route'), ['token: u64', 'Option<H256>'])
  assert.deepEqual(current.get('Ledger.Flush'), ['scope: (u8, u64)', ''])
  assert.deepEqual(current.get('Ledger.Route'), ['scope: (u8, u64)', 'Option<H256>'])
  assert.deepEqual(current.get('Ledger.Backlog'), ['', '(u32,u32,u32,Vec<(u8,u64)>)'])
  const old = new Map(current)
  for (const name of ['GeographyView.Page','WorldTiles.Cells'] as const){
    assert(!current.has(name))
    old.set(name,[...signatures[name]])
    keys.delete(name)
  }
  for (const method of keys) {
    assert.ok(current.has(method), method)
    const previous = added.get(method) ?? signatures[method as keyof typeof signatures]
    const expected=coordinates(method,previous)
    if (['Estate.Page', 'Estate.Title', 'Delivery.Receipt', 'Estate.Inventory', 'Trade.LatestOrder', 'Trade.TradeOrder', 'WorldMobility.Journey'].includes(method)) expected[1] = ''
    if (method === 'Delivery.Accept') expected[0] = 'issued: (u64, [u64; 2])'
    if(method==='WorldAtlas.Origin')expected[1]='(u16,u16)'
    if(method==='Directory.Descriptor')expected[1]=expected[1]!.replace(')),H256,[H256;11]', '),(u8,[(i32,i32);9])),H256,[H256;11]')
    assert.deepEqual(current.get(method),expected,method)
    if (method in signatures) old.set(method, [...signatures[method as keyof typeof signatures]])
  }
  for (const method of added.keys()) assert.ok(keys.has(method))
  for (const name of ['WorldTiles.Cells', 'WorldAtlas.Chunk']) assert(!keys.has(name))
  old.set('WorldAtlas.Chunk', ['x: i32, z: i32', 'Option<Vec<u64>>'])
  old.set('WorldMobility.QuoteRoute', ['start: u64, route: (u16, Vec<u8>)', 'Option<(u64,u128)>'])
  for (const program of lock) for (const method of Object.keys(program.headers)) {
    assert.ok(old.has(method), method)
    assert.deepEqual(signatures[method as keyof typeof signatures], old.get(method), method)
  }
  assert.deepEqual(current.get('WorldAtlas.Origin'), ['', '(u16,u16)'])
  assert.deepEqual(current.get('GeographyView.Territory'), ['', '(u32,u64,u64,u64,Vec<(i32,i32)>)'])
  assert.deepEqual(current.get('WorldAtlas.Begin'),['',''])
  assert.deepEqual(signatures['WorldTiles.Cells'], [
    'cx: i32, cz: i32, offsets: Vec<u16>',
    'Option<Vec<((u64,u64,i8,u32,u32,[u32;2],u8),([i32;4],i32,u16,u8,bool,i8,i16,i16),(u8,u8,i16),([i8;4],u8,Option<i16>,Option<(u8,i16)>))>>',
  ])
  for (const key of ['WorldSurface.Habitat','WorldSurface.Watershed','WorldSurface.SurfaceAt','Rounds.Evidence'])
    assert.equal(current.has(key),false)
  assert.equal(readFileSync(new URL('../sdk/councilExplorerAbi.ts', import.meta.url), 'utf8'), renderAbi(old))
})

test('catalog matches every deployed header and only public immutable methods reach snapshots', async () => {
  const { catalog, inspect, snapshots } = fixture()
  assert.deepEqual(
    catalog.map((r) => r.id),
    deployedCode.flatMap((c) => Object.keys(c.headers).map((k) => `${c.pkg}:${k}`)),
  )
  const sample: Record<string, string> = { H256: hash, bool: 'false', route: 'wens', plots: '0,1' }
  for (const row of catalog) {
    if (row.output && row.method !== 'Access.Witness') {
      assert.equal(row.kind, 'read', row.id)
      const values = Object.fromEntries(row.fields.map((f) => [f.name, sample[f.type] ?? '1']))
      await inspect(hash, row.id, values)
    } else {
      await assert.rejects(inspect(hash, row.id, {}), /READ_ONLY/)
      if (row.kind === 'write') assert.ok(row.source === 'deployment' || row.actions.length, row.id)
      else assert.equal(row.actions.length, 0, row.id)
    }
  }
  assert.equal(snapshots(), catalog.filter((r) => r.kind === 'read').length)
  const lookup = (method: string) => catalog.find((row) => row.method === method)!
  assert.equal(lookup('WorldCatalog.Publish').kind, 'callback')
  assert.equal(lookup('Access.Witness').kind, 'callback')
  for (const name of ['Registration.Attest', 'Directory.Activate', 'Directory.Deliver']) {
    assert.equal(lookup(name).source, 'deployment')
    assert.deepEqual(lookup(name).actions, [])
  }
  for (const [method, action] of Object.entries({
    'Birth.Recover': 'recoverBirth',
    'Operations.ResumePurchase': 'resumePurchase',
    'Recovery.Close': 'closeAction',
    'Settlement.RetryPayment': 'retryPayment',
    'Distribution.Deliver': 'deliverStock',
  }))
    assert.deepEqual(lookup(method).actions, [action])
})

test('SCALE matches Rust nested references, optionals, route packing and exact wide integers', async () => {
  const { inspect, calls } = fixture()
  const n = (2n ** 128n - 1n).toString()
  await inspect(hash, 'resident:ResidentIdentity.ChangeAt', { subject: '2', version: '3' })
  await inspect(hash, 'world:WorldMobility.QuoteRoute', { start: '1', route: 'WENSS' })
  await inspect(hash, 'environment:WorldSky.SkyAt', { plot: '0' })
  await inspect(hash, 'environment:WorldClimate.ProjectCover', {
    plot: '1',
    c0: '-1',
    c1: '2',
    c2: '0',
    c3: '0',
    altitude: '-5',
    relief: '3',
    water: '1',
    shore: 'true',
    wood: '42',
  })
  await inspect(hash, 'land:Operations.PurchaseResult', { who: hash, nonce: n })
  assert.deepEqual(calls, [
    encode('(((H256,H256),u32,u64,u64),u64)', [[[VARA_LOCAL, hash], 1, 0, 2], 3]),
    encode('(u64,(u16,Vec<u8>))', [1, [5, [228, 3]]]),
    encode('(u64,Option<u32>)', [0, null]),
    encode('(u64,([i32;4],i32,i32,u8,bool),u32)', [1, [[-1, 2, 0, 0], -5, 3, 1, true], 42]),
    encode('(H256,u128)', [hash, n]),
  ])
  const summary = await inspect(hash, 'treasury:Vault.Summary', {})
  assert.ok(Array.isArray(summary))
  assert.equal(summary[1], (2n ** 127n).toString())
})

test('reject unavailable slots, arbitrary data, malformed hashes and out-of-range inputs before RPC', async () => {
  const { inspect, snapshots } = fixture(10)
  await assert.rejects(inspect(hash, 'treasury:Vault.Summary', {}), /UNAVAILABLE/)
  await assert.rejects(inspect('latest', 'resident:Residents.Census', {}), /BLOCK/)
  await assert.rejects(inspect(hash, hash, {}), /READ_ONLY/)
  const bad: [string, Record<string, string>][] = [
    ['resident:Residents.Census', { payload: hash }],
    ['land:Estate.Page', { ids: '1,'.repeat(256) + '2' }],
    ['world:WorldMobility.QuoteRoute', { start: '1', route: '0xff' }],
    ['world:WorldAtlas.Chunk', { x: '-8193', z: '0' }],
    ['world:Settlement.Order', { who: hash, nonce: (2n ** 128n).toString() }],
    ['world:Settlement.Order', { who: '0x00', nonce: '1' }],
    ['resident:Residents.OwnerOf', { token: '1e4' }],
    ['resident:Residents.OwnerOf', {}],
  ]
  for (const [id, args] of bad) await assert.rejects(inspect(hash, id, args), /INPUT/)
  assert.equal(snapshots(), 0)
})
