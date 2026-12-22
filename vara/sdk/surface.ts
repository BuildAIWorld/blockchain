import { u8aToHex } from '@polkadot/util'
import { surfaceHeaders } from './genesisHeaders.js'
import { gridHeaders } from './worldRegistryHeaders.js'
import { query, type Registry } from './registry.js'
import { worldPoint } from './worldGrid.js'

type GridManifest = [[string, string], number, number, number, number, number, number]
export function checkGridManifest(
  [[chain, root], version, min, max, chunk, region, writer]: GridManifest,
  network: string,
  program: string,
) {
  if (
    chain !== network ||
    root !== program ||
    version !== 1 ||
    min !== -524288 ||
    max !== 524287 ||
    chunk !== 64 ||
    region !== 1024 ||
    writer !== 0
  )
    throw Error('WORLD_GRID')
}

export async function verifyGrid(reg: Registry, at: string) {
  if (
    (reg.deployment !== 19 &&
      reg.deployment !== 20 &&
      reg.deployment !== 22 &&
      reg.deployment !== 23) ||
    !reg.root
  )
    throw Error('UNSUPPORTED_DEPLOYMENT')
  const data = (await query(
    { ...reg, program: reg.root.address },
    gridHeaders.GridManifest,
    at,
    '((H256,H256),u16,i32,i32,u16,u16,u32)',
    0,
    3,
  )) as GridManifest
  checkGridManifest(data, reg.api.genesisHash.toHex(), reg.program)
}

function encodedId(reg: Registry, plot: number) {
  if (
    (reg.deployment !== 19 &&
      reg.deployment !== 20 &&
      reg.deployment !== 22 &&
      reg.deployment !== 23) ||
    !reg.root
  )
    throw Error('UNSUPPORTED_DEPLOYMENT')
  worldPoint(plot)
  return u8aToHex(reg.api.createType('u64', plot).toU8a()).slice(2)
}

export async function locate(reg: Registry, at: string, plot: number) {
  const payload = gridHeaders.Locate + encodedId(reg, plot)
  const row = (await query(
    { ...reg, program: reg.root!.address },
    payload,
    at,
    'Option<((i32,i32),(i32,i32),(u8,u8),u32)>',
    0,
    3,
  )) as [[number, number], [number, number], [number, number], number] | null
  if (!row) throw Error('WORLD_GRID')
  const [[x, z], [cx, cz], [dx, dz], region] = row
  const point = worldPoint(plot)
  if (
    x !== point.x ||
    z !== point.z ||
    dx >= 64 ||
    dz >= 64 ||
    cx * 64 + dx !== x ||
    cz * 64 + dz !== z ||
    region !== 1 + (Math.floor(z / 1024) + 512) * 1024 + Math.floor(x / 1024) + 512
  )
    throw Error('WORLD_GRID')
  return { x, z, cx, cz, dx, dz, region }
}

type SurfaceRow = [
  [number, number, number, number],
  number,
  number,
  number,
  boolean,
  number,
  number,
  number,
]
export async function surfaceAt(reg: Registry, at: string, plot: number) {
  const payload = surfaceHeaders.SurfaceAt + encodedId(reg, plot)
  const row = (await query(
    reg,
    payload,
    at,
    'Option<([i32;4],i32,u16,u8,bool,i8,i16,i16)>',
    0,
    4,
  )) as SurfaceRow | null
  if (!row) return null
  const [cornersDm, heightDm, reliefDm, water, mixed, terrain, forest, vein] = row
  if (
    reg.deployment === 23 &&
    (heightDm !== Math.floor(cornersDm.reduce((sum, n) => sum + n, 0) / 4) ||
      reliefDm !== Math.max(...cornersDm) - Math.min(...cornersDm) ||
      water > 3 ||
      (water ? terrain !== 1 - water : terrain < 1 || terrain > 4) ||
      [forest, vein].some((n) => n < -1024 || n > 1023))
  )
    throw Error('WORLD_SURFACE')
  return { cornersDm, heightDm, reliefDm, water, mixed, terrain, forest, vein }
}
