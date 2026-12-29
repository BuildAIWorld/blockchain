import assert from 'node:assert/strict'
import { test } from 'node:test'
import { TypeRegistry } from '@polkadot/types'
import { worldId } from '@myaiworld/protocol'
import { selector, type Snapshot } from '../sdk/foundation.js'
import { cellsType, tileReader, type Tile } from '../sdk/foundationTiles.js'
import { argumentsFor, inputs } from '../sdk/councilExplorerInputs.js'
import { rustInventory } from './councilExplorerAbi.js'

const registry = new TypeRegistry()
const zero = '0x' + '00'.repeat(32)
function fixture() {
  const calls: number[][] = []
  let rows: unknown[] = Array(64).fill(0)
  const snapshot = {
    world: zero,
    at: zero,
    encode: (_: string, args: unknown) => JSON.stringify(args),
    async read(role: number, key: string, type: string, args: string) {
      assert.equal(role, 4)
      if (key === 'WorldAtlas.Chunk') return rows
      assert.equal(key, 'WorldTiles.Cells')
      assert.equal(type, cellsType)
      const [cx, cz, offsets] = JSON.parse(args) as [number, number, number[]]
      assert.ok(offsets.length && offsets.length <= 64)
      assert.deepEqual(
        offsets,
        [...new Set(offsets)].sort((a, b) => a - b),
      )
      calls.push(offsets)
      const data = offsets.map((n): Tile => [
        [worldId(cx * 64 + (n % 64), cz * 64 + (n >> 6)), 0, 1, 0, 1, [3, 4], 15],
        [[2, 3, 4, 5], 3, 3, 0, false, 1, -10, 20],
        [0, 0, 0],
        [[1, 2, -1, -2], 0, null, null],
      ])
      const bytes = registry.createType(type, data).toU8a()
      return registry.createType(type, bytes).toJSON()
    },
  } as unknown as Snapshot
  return {
    snapshot,
    calls,
    set: (value: unknown[]) => {
      rows = value
    },
  }
}

test('ABI 38 compact SCALE and bounded explorer inputs match Rust and stay off the old binding', () => {
  const [args, result] = rustInventory().get('WorldTiles.Cells')!
  assert.equal(result, cellsType)
  assert.equal(selector(4, 'WorldTiles.Cells').service, 3)
  const encode = (type: string, value: unknown) => registry.createType(type, value).toHex()
  const run = (offsets: string) =>
    argumentsFor({ encode } as never, inputs(args!), { cx: '-1', cz: '0', offsets })
  assert.ok(run('0,4095').endsWith(encode('Vec<u16>', [0, 4095])))
  for (const bad of [
    '',
    '0,0',
    '2,1',
    '-1',
    '4096',
    Array.from({ length: 65 }, (_, i) => i).join(','),
  ])
    assert.throws(() => run(bad), /EXPLORER_INPUT/)
})

test('sparse and dense frames retain precision, delta batches and isolation at negative seams', async () => {
  const { snapshot: s, calls, set } = fixture()
  const load = tileReader()
  const view = { x: -992, z: -992, radius: 31 }
  const rows = Array(64).fill(0)
  set(rows)
  assert.equal((await load(s, 1, 0, 4000, view)).tiles.length, 0)
  rows[1] = '0xffffffffffffffff'
  rows[2] = 14
  const first = await load({ ...s, at: '0xaa' }, 2, 66, 4000, view)
  assert.deepEqual(
    calls.map((v) => v.length),
    [64, 2],
  )
  assert.equal(first.tiles.length, 66)
  assert.equal(first.tiles.at(-1)![0][0], worldId(-1021, -1022))
  first.tiles[0]![0][5][0] = 999
  rows[2] = 30
  const next = await load({ ...s, at: '0xbb' }, 3, 67, 67, view)
  assert.deepEqual(calls.at(-1), [132])
  assert.equal(next.tiles[0]![0][5][0], 3)
  assert.ok(next.tiles.every((t) => t[0][6] === 0))
  rows[1] = 0
  await load({ ...s, at: '0xcc' }, 4, 68, 100, view)
  assert.deepEqual(calls.at(-1), [129, 130, 131, 132])
  await load(s, 2, 66, 100, view)
  await load({ ...s, world: 'different' }, 5, 70, 100, view)
  assert.equal(calls.length, 6)
})

test('high bits and the outermost cells never wrap, malformed and oversized views fail', async () => {
  const { snapshot: s, set } = fixture()
  const load = tileReader()
  const rows = Array(64).fill(0)
  rows[63] = '0x8000000000000000'
  rows[0] = 1
  set(rows)
  for (const x of [-524288, 524287]) {
    const { tiles } = await load(s, 1, 2, 20, { x, z: x, radius: 0 })
    assert.equal(tiles[0]![0][0], worldId(x, x))
    assert.equal(tiles[0]![0][6], x < 0 ? 10 : 5)
  }
  for (const radius of [-1, 0.2, 129])
    await assert.rejects(load(s, 1, 1, 20, { x: 0, z: 0, radius }), /WORLD_VIEWPORT/)
  for (const bad of [
    [],
    Array(64).fill(-1),
    Array(64).fill(2 ** 60),
    Array(64).fill('18446744073709551616'),
  ]) {
    set(bad)
    await assert.rejects(
      load({ ...s, at: '0xbad' }, 2, 1, 20, { x: 0, z: 0, radius: 1 }),
      /WORLD_BITMAP/,
    )
  }
})

test('ABI 38 SDK and ABI 40 coordinate pages have distinct selectors and equal-width fields', async () => {
  const { default: lock } = await import('../scripts/foundation-contracts-v38.json', { with: { type: 'json' } })
  const { mapAbi } = await import('../sdk/foundationTiles.js')
  const { explorer } = await import('../sdk/councilExplorer.js')
  const route = selector
  assert.equal(mapAbi, 38)
  assert.deepEqual(route(4, 'WorldTiles.Cells'), {
    header: lock[4].headers['WorldTiles.Cells'],
    service: 3,
  })
  assert.throws(() => route(4, 'WorldPlotNumbers.Number'), /WORLD_BINDING/)
  const { catalog } = explorer({ peers: lock.map((p: { codeId: string }) => p.codeId) })
  const method = (key: string) => catalog.find((r: { method: string }) => r.method === key)
  assert.equal(method('WorldTiles.Cells').kind, 'read')
  const page = method('GeographyView.Page')
  assert.equal(page.columns, 'plot discoverer elevation until round initial mask')
  assert.equal(page.output, 'Vec<(u64,u64,i8,u32,u32,[u32;2],u8)>')
  const { default: xy } = await import('../scripts/foundation-contracts-v40.json', { with: { type: 'json' } })
  const [input, output] = rustInventory().get('GeographyView.Page')!
  assert.notEqual(xy[4].headers['GeographyView.Page'], lock[4].headers['GeographyView.Page'])
  assert.equal(input, 'start: Point')
  assert.equal(output, 'Vec<((i32,i32),u64,i8,u32,u32,[u32;2],u8)>')
  const rows = Array.from({ length: 108 }, (_, i) => [
    worldId(i - 54, 0), 0, 1, 0, 0, [4 + i, 1], 15,
  ])
  const encoded = registry.createType(page.output, rows).toU8a()
  assert.deepEqual(registry.createType(page.output, encoded).toJSON(), rows)
  const points = rows.map(([, ...data], i) => [[i - 54, 0], ...data])
  const pairs = registry.createType(output, points).toU8a()
  assert.equal(pairs.length, encoded.length)
  assert.notDeepEqual(pairs, encoded)
  assert.deepEqual(registry.createType(output, pairs).toJSON(), points)

  assert.equal(method('WorldActivity.Record').kind, 'callback')
  assert.equal(method('WorldAtlas.Origin').output, '(u16,u16,u32,H256,u32)')
  assert.equal(
    method('GeographyView.Territory').columns,
    'side capacity revealed habitable origins',
  )
})
