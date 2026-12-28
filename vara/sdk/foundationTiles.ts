// A viewport owns only its last complete frame. Mutable land and account data
// never enter the immutable cache. The snapshot layer deduplicates same-head reads.
import { worldId, worldNeighbors, worldPoint, plotLocation } from '@myaiworld/protocol'
import type { Snapshot } from './foundation.js'

export const mapAbi = 38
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
  const { x, z } = worldPoint(id)
  const { chunk, offset } = plotLocation(x, z)
  const rows = (await s.read(
    4,
    'WorldTiles.Cells',
    cellsType,
    s.encode('(i32,i32,Vec<u16>)', [chunk.x, chunk.z, [offset]]),
  )) as Tile[] | null
  if (rows === null) return null
  if (rows.length !== 1 || rows[0]?.[0][0] !== id) throw Error('WORLD_TILES')
  return rows[0]
}

export const cellsType =
  'Option<Vec<((u64,u64,i8,u32,u32,[u32;2],u8),([i32;4],i32,u16,u8,bool,i8,i16,i16),(u8,u8,i16),([i8;4],u8,Option<i16>,Option<(u8,i16)>))>>'
type Chunk = { bitmap: bigint[]; cells: Map<number, Tile> }
type Frame = {
  world: string
  at: string
  block: number
  count: number
  chunks: Map<string, Chunk>
}

export async function territoryAt(s: Snapshot) {
  const [side, active, count, habitable, centers] = (await s.read(
    4,
    'GeographyView.Territory',
    '(u32,u64,u64,u64,Vec<u64>)',
  )) as [number, number, number, number, number[]]
  if (active !== 400_000_000 || count > active) throw Error('WORLD_RULES')
  return { side, active, count, habitable, centers }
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
          const rows = await s.read(
            4,
            'WorldAtlas.Chunk',
            'Option<Vec<u64>>',
            s.encode('(i32,i32)', [cx, cz]),
          )
          if (!Array.isArray(rows) || rows.length !== 64) throw Error('WORLD_BITMAP')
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
          const result = (await s.read(
            4,
            'WorldTiles.Cells',
            cellsType,
            s.encode('(i32,i32,Vec<u16>)', [cx, cz, offsets]),
          )) as Tile[] | null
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
