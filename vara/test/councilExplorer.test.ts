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

test('ABI 38 matches current Rust exports and omits retired queries', () => {
  const current = rustInventory()
  const lock = JSON.parse(readFileSync(new URL('../scripts/foundation-contracts-v38.json', import.meta.url), 'utf8'))
  // The contract release precedes SDK publication. Verify both sides of the field removal.
  const published = new Map(current)
  for (const key of ['WorldTiles.Cells', 'GeographyView.Page']) {
    const [args, output] = current.get(key)!
    assert.ok(output!.includes('u64,u64,i8,u32,u32,[u32;2],u8'))
    published.set(key, [args!, output!.replace('u64,u64,i8,', 'u64,u64,bool,i8,')])
  }
  for (const program of lock) for (const method of Object.keys(program.headers)) {
    assert.ok(current.has(method), method)
    assert.deepEqual(signatures[method as keyof typeof signatures], published.get(method), method)
  }
  assert.deepEqual(current.get('WorldAtlas.Origin'), ['', '(u16,u16,u32,H256,u32)'])
  assert.deepEqual(current.get('GeographyView.Territory'), ['', '(u32,u64,u64,u64,Vec<u64>)'])
  assert.deepEqual(current.get('WorldTiles.Cells'), [
    'cx: i32, cz: i32, offsets: Vec<u16>',
    'Option<Vec<((u64,u64,i8,u32,u32,[u32;2],u8),([i32;4],i32,u16,u8,bool,i8,i16,i16),(u8,u8,i16),([i8;4],u8,Option<i16>,Option<(u8,i16)>))>>',
  ])
  for (const key of ['WorldSurface.Habitat','WorldSurface.Watershed','WorldSurface.SurfaceAt','Rounds.Evidence'])
    assert.equal(current.has(key),false)
  assert.equal(readFileSync(new URL('../sdk/councilExplorerAbi.ts', import.meta.url), 'utf8'), renderAbi(published))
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
