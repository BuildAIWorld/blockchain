// A viewport owns only its last complete frame. Mutable land and account data
// never enter the immutable cache. The snapshot layer deduplicates same-head reads.
import { worldId, worldNeighbors, worldPoint } from '@myaiworld/protocol'
import { hexToU8a } from '@polkadot/util'
import { point, plot, type XY } from './foundationWire.js'
import type { Snapshot } from './foundation.js'

export const mapAbi = 45
export type Viewport = { x: number; z: number; radius: number }
export type Cell = [number, number, number, number, number, [number, number], number]
type Four = [number, number, number, number]
export type Tile = [
  Cell,
  [Four, number, number, number, boolean, number, number, number],
  [number, number, number],
  [Four, number, number | null, [number, number] | null],
]
const loaded = new WeakMap<Snapshot, Map<number, Tile>>()
export async function tileAt(s: Snapshot, id: number) {
  const cached = loaded.get(s)?.get(id)
  if (cached) return cached
  return (await cellsAt(s, [id]))[0] ?? null
}

function scope(x: number, z: number) {
  return 1 + ((x + 524288) >> 10) + ((z + 524288) >> 10) * 1024
}
export async function bitmapAt(s: Snapshot, x: number, z: number) {
  const rows = await s.storage(
    scope(x * 64, z * 64),
    2,
    'Option<Vec<u64>>',
    s.encode('(i32,i32)', [x, z]),
  )
  if (rows === undefined) return Array<number>(64).fill(0)
  if (!Array.isArray(rows) || rows.length !== 64) throw Error('WORLD_BITMAP')
  return rows
}
export const cellsType = 'Option<Vec<((i32,i32),[u8;46])>>'
export function unpackTile(id: number, raw: string): Tile {
  if (!/^0x[0-9a-f]{92}$/.test(raw)) throw Error('WORLD_TILES')
  const v = new DataView(hexToU8a(raw).buffer)
  const i16 = (i: number) => v.getInt16(i, true)
  const corners = [19, 21, 23, 25].map(i16) as Four
  const drift = [27, 28, 29, 30].map((i) => v.getInt8(i)) as Four
  const water = v.getUint8(31),
    elevation = v.getInt8(18)
  const mean = Math.floor(corners.reduce((a, b) => a + b, 0) / 4)
  const relief = Math.max(...corners) - Math.min(...corners)
  const mixed = corners.some((h) => h > 0 === !!water)
  const level = i16(41),
    side = v.getUint8(43),
    founder = Number(v.getBigUint64(0, true))
  if (!Number.isSafeInteger(founder)) throw Error('WORLD_TILES')
  const mask = worldNeighbors(id).reduce((m, n, i) => (n < 0 ? m : m | (1 << i)), 0)
  return [
    [
      id,
      founder,
      elevation,
      v.getUint32(8, true),
      v.getUint32(12, true),
      [v.getUint8(16), v.getUint8(17)],
      mask,
    ],
    [corners, mean, relief, water, mixed, elevation, i16(32), i16(34)],
    [v.getUint8(36), v.getUint8(37), i16(38)],
    [drift, v.getUint8(40), level === -32768 ? null : level, side === 255 ? null : [side, i16(44)]],
  ]
}
async function cellsAt(s: Snapshot, ids: number[]) {
  const [x, z] = point(ids[0]!)
  const data = await s.storage(
    scope(x, z),
    1,
    cellsType,
    s.encode('Vec<(i32,i32)>', ids.map(point)),
  )
  if (data === undefined) return []
  if (!Array.isArray(data) || data.length > ids.length) throw Error('WORLD_TILES')
  return (data as [XY, string][]).map(([p, bytes], i) => {
    const id = plot(p)
    if (ids[i] !== id) throw Error('WORLD_TILES')
    return unpackTile(id, bytes)
  })
}

// Every revealed component includes a genesis center. Only walk into a
// neighbouring chunk if the edge facing that chunk has a revealed cell.
export async function allCells(s: Snapshot, centers: number[], count: number) {
  const queue = new Map<string, [number, number]>()
  function add(x: number, z: number) {
    if (x >= -8192 && x < 8192 && z >= -8192 && z < 8192) queue.set(x + ',' + z, [x, z])
  }
  for (const id of centers) {
    const { x, z } = worldPoint(id)
    add(x >> 6, z >> 6)
  }
  const cells = new Map<number, Tile>()
  for (const [x, z] of queue.values()) {
    const bits = (await bitmapAt(s, x, z)).map(word)
    if (bits[0]) add(x, z - 1)
    if (bits[63]) add(x, z + 1)
    const ids: number[] = []
    bits.forEach((row, j) => {
      if (row & 1n) add(x - 1, z)
      if (row >> 63n) add(x + 1, z)
      for (let i = 0; row; i++, row >>= 1n) if (row & 1n) ids.push(worldId(x * 64 + i, z * 64 + j))
    })
    for (let i = 0; i < ids.length; i += 256) {
      const batch = ids.slice(i, i + 256)
      const rows = await cellsAt(s, batch)
      if (rows.length !== batch.length) throw Error('WORLD_TILES')
      for (const tile of rows) {
        if (count >= 400000000) tile[0][6] = 0
        cells.set(tile[0][0], tile)
      }
    }
    if (cells.size > count) throw Error('WORLD_PAGE')
  }
  if (cells.size !== count || centers.some((k) => !cells.has(k))) throw Error('WORLD_PAGE')
  loaded.set(s, cells)
  return [...cells.values()].map((t) => t[0]).sort((a, b) => a[0] - b[0])
}
type Chunk = { bitmap: bigint[]; cells: Map<number, Tile> }
type Frame = {
  world: string
  at: string
  block: number
  count: number
  chunks: Map<string, Chunk>
}

export async function territoryAt(s: Snapshot) {
  const [side, active, count, centers] = (await s.read(
    4,
    'GeographyView.Territory',
    '(u32,u64,u64,Vec<u64>)',
  )) as [number, number, number, number[]]
  if (active !== 400_000_000 || count > active) throw Error('WORLD_RULES')
  return { side, active, count, centers }
}

// Reject the incomplete final interval rather than favoring low ranks.
function uniform(size: number, draw: () => number) {
  const limit = 2 ** 32 - (2 ** 32 % size)
  let value
  do value = draw()
  while (value >= limit)
  return value % size
}

export async function randomBirthplace(
  s: Snapshot,
  exclude?: number,
  draw = () => globalThis.crypto.getRandomValues(new Uint32Array(1))[0]!,
) {
  const { count } = await territoryAt(s)
  if (!Number.isInteger(count) || count < 1) throw Error('WORLD_TILES')
  async function resolve(rank: number) {
    const route = await s.read(
      4,
      'GeographyView.TileRegion',
      'Option<(u32,u32)>',
      s.encode('u32', rank),
    ) as [number, number] | null
    if (!route) throw Error('WORLD_STOCK_PENDING')
    const [region, offset] = route
    if (region < 1 || region > 2 ** 20 || offset >= 2 ** 20) throw Error('WORLD_TILES')
    const cell = await s.storage(region, 6, 'Option<(i32,i32)>', s.encode('u32', offset)) as XY | undefined
    if (!cell || scope(...cell) !== region) throw Error('WORLD_TILES')
    return plot(cell)
  }
  const rank = uniform(count, draw)
  let id = await resolve(rank)
  if (id === exclude && count > 1) {
    // Only a hit needs a second lookup. Skip that rank in the smaller interval.
    const next = uniform(count - 1, draw)
    id = await resolve(next >= rank ? next + 1 : next)
    if (id === exclude) throw Error('WORLD_TILES')
  }
  if (!(await tileAt(s, id))) throw Error('WORLD_TILES')
  return id
}

function word(value: unknown) {
  if (
    !(typeof value === 'number' && Number.isSafeInteger(value)) &&
    !(typeof value === 'string' && /^(0x[0-9a-f]{1,16}|[0-9]{1,20})$/.test(value))
  )
    throw Error('WORLD_BITMAP')
  const n = BigInt(value as number | string)
  if (n < 0n || n >= 1n << 64n) throw Error('WORLD_BITMAP')
  return n
}

export function tileReader() {
  let last: Frame | undefined
  let generation = 0
  return async (s: Snapshot, block: number, count: number, cap: number, view: Viewport) => {
    const { x, z, radius } = view
    worldId(x, z)
    if (!Number.isInteger(radius) || radius < 0 || radius > 128) throw Error('WORLD_VIEWPORT')
    const minX = Math.max(-524288, x - radius),
      maxX = Math.min(524287, x + radius)
    const minZ = Math.max(-524288, z - radius),
      maxZ = Math.min(524287, z + radius)
    const ticket = ++generation
    const prev =
      last &&
      last.world === s.world &&
      count >= last.count &&
      (block > last.block || (last.at === s.at && block === last.block))
        ? last
        : undefined
    if (!prev) last = undefined
    const chunks = new Map<string, Chunk>()
    const tiles: Tile[] = []
    for (let cz = minZ >> 6; cz <= maxZ >> 6; cz++) {
      for (let cx = minX >> 6; cx <= maxX >> 6; cx++) {
        const key = cx + ',' + cz
        let prior = prev?.chunks.get(key)
        let bitmap = prior && prev?.at === s.at ? prior.bitmap : undefined
        if (!bitmap) {
          const rows = await bitmapAt(s, cx, cz)
          bitmap = rows.map(word)
        }
        if (prior?.bitmap.some((bits, i) => (bits & bitmap[i]!) !== bits)) prior = undefined
        const cells = new Map<number, Tile>()
        const missing: number[] = []
        const id = (n: number) => worldId(cx * 64 + (n % 64), cz * 64 + (n >> 6))
        for (let j = Math.max(0, minZ - cz * 64); j <= Math.min(63, maxZ - cz * 64); j++) {
          const bits = bitmap[j]!
          if (!bits) continue
          for (let i = Math.max(0, minX - cx * 64); i <= Math.min(63, maxX - cx * 64); i++) {
            if (!(bits & (1n << BigInt(i)))) continue
            const n = j * 64 + i
            const cached = prior?.cells.get(n)
            if (cached) cells.set(n, cached)
            else missing.push(n)
          }
        }
        for (let i = 0; i < missing.length; i += 64) {
          const offsets = missing.slice(i, i + 64)
          const result = await cellsAt(s, offsets.map(id))
          if (!result || result.length !== offsets.length) throw Error('WORLD_TILES')
          offsets.forEach((n, k) => {
            const row = result[k]!
            if (row[0][0] !== id(n)) throw Error('WORLD_TILES')
            cells.set(n, row)
          })
        }
        chunks.set(key, { bitmap, cells })
        for (const row of cells.values()) {
          const tile = structuredClone(row)
          tile[0][6] =
            count >= cap
              ? 0
              : worldNeighbors(tile[0][0]).reduce(
                  (bits, neighbor, i) => (neighbor < 0 ? bits : bits | (1 << i)),
                  0,
                )
          tiles.push(tile)
        }
      }
    }
    if (tiles.length > count) throw Error('WORLD_TILES')
    if (ticket === generation) last = { world: s.world, at: s.at, block, count, chunks }
    tiles.sort((a, b) => a[0][0] - b[0][0])
    loaded.set(s, new Map(tiles.map((tile) => [tile[0][0], tile])))
    return { tiles, viewport: { minX, maxX, minZ, maxZ } }
  }
}
