import { packed } from './partitionRows.js'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { TypeRegistry } from '@polkadot/types'
import { worldId } from '@myaiworld/protocol'
import { selector, type Snapshot } from '../sdk/foundation.js'
import { cellsType, randomBirthplace, tileReader, type Tile } from '../sdk/foundationTiles.js'
import { argumentsFor, inputs } from '../sdk/councilExplorerInputs.js'
import { signatures } from '../sdk/councilExplorerAbi.js'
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
    async storage(scope: number, method: number, type: string, args: string) {
      if (method === 2) return rows
      assert.equal(method,1)
      assert.equal(type,cellsType)
      const points = JSON.parse(args)
      const [cx,cz] = points[0].map((n:number)=>n>>6)
      const offsets = points.map(([x,z]:number[])=> (x&63)+(z&63)*64)
      assert.equal(scope,1+(cx+8192>>4)+(cz+8192>>4)*1024)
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
      const bytes = registry.createType(type, data.map(t=>packed(...t))).toU8a()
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

test('ABI 45 signed point batches and explorer limits match the partition binding', () => {
  const args = signatures['Estate.Page'][0]
  const encode = (type: string, value: unknown) => registry.createType(type, value).toHex()
  const run = (ids: string) => argumentsFor({ encode } as never, inputs(args), { ids })
  assert.equal(run('0,4095'),encode('Vec<(i32,i32)>',[[-524288,-524288],[-520193,-524288]]))
  for (const bad of ['', '-1',String(2**40),Array(257).fill('1').join(',')])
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

test('ABI 45 replaces central tiles and pages with verified partition routes',async()=>{
  const {default:lock} = await import('../scripts/foundation-contracts-v45.json',{with:{type:'json'}})
  const {mapAbi} = await import('../sdk/foundationTiles.js')
  assert.equal(mapAbi,45)
  assert.equal(selector(4,'Partitions.Manifest').header,lock[4].headers['Partitions.Manifest'])
  for(const method of ['WorldTiles.Cells','GeographyView.Page','WorldAtlas.Chunk']) {
    assert.throws(()=>selector(4,method as never),/WORLD_BINDING/)
    assert(!rustInventory().has(method))
  }
  assert.equal(signatures['WorldAtlas.Origin'][1],'(u16,u16)')
  assert.equal(signatures['WorldActivity.Record'][1],'')
  const ids = [-524288,-85,0,85,524287].map(x=>worldId(x,0))
  const pairs = registry.createType('Vec<(i32,i32)>',ids.map(id=>[id%1048576-524288,0])).toU8a()
  const encoded = registry.createType('Vec<u64>',ids).toU8a()
  assert.equal(pairs.length,encoded.length)
  assert.notDeepEqual(pairs,encoded)
})

test('birth draws resolve global ranks across partitions and skip the current plot without a scan', async () => {
  const cells = [[-1, -1], [0, 0], [1023, 5]] as const
  const ids = cells.map(([x,z]) => worldId(x,z))
  const ranks: number[] = []
  let count = 3
  const s = {
    encode: (_: string, value: unknown) => JSON.stringify(value),
    read: (_: number, method: string, type: string, args: string) => {
      if (method === 'GeographyView.Territory') return [256, 400000000, count, ids]
      assert.equal(method, 'GeographyView.TileRegion')
      assert.equal(type, 'Option<(u32,u32)>')
      const rank = Number(args)
      ranks.push(rank)
      return rank ? [524801, rank - 1] : [523776, 0]
    },
    storage: (region: number, method: number, type: string, args: string) => {
      if (method === 6) return cells[region === 523776 ? 0 : 1 + Number(args)]
      assert.equal(type, cellsType)
      const [[x,z]] = JSON.parse(args)
      return [packed([worldId(x,z), 0, -2])]
    },
  } as unknown as Snapshot
  for (let i = 0; i < count; i++)
    assert.equal(await randomBirthplace(s, undefined, () => i), ids[i])
  assert.deepEqual(ranks.splice(0), [0,1,2])
  for (let skip = 0; skip < 3; skip++) {
    const others = ids.filter((_, i) => i !== skip)
    for (const next of [0,1]) {
      const draws = [0xffffffff, skip, next]
      assert.equal(await randomBirthplace(s, ids[skip], () => draws.shift()!), others[next])
      assert.deepEqual(ranks.splice(0), [skip, ids.indexOf(others[next]!)])
    }
  }
  count = 1
  assert.equal(await randomBirthplace(s, ids[0], () => 0), ids[0])
  s.storage = async () => undefined
  await assert.rejects(randomBirthplace(s), /WORLD_TILES/)
  s.storage = async () => [0,0]
  await assert.rejects(randomBirthplace(s), /WORLD_TILES/)
  count = 0
  await assert.rejects(randomBirthplace(s), /WORLD_TILES/)
})
