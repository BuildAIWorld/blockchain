import { hexToU8a, u8aToHex } from '@polkadot/util'
import type { GatherAction, ResourceSite, ResourceStock, Plot } from '@myaiworld/protocol'
import { gatherProgram, landProgram } from './deployment.js'
import { gatherHeaders } from './gatherHeaders.js'
import { query, type Registry } from './registry.js'

export const stockType =
  '(H256,[u16;2],Vec<(u16,u32,[u16;2],Option<u8>,[u8;2])>,Option<(u16,u32,u8,u8)>)'

type Pair = [number, number]
type Row = [number, number, Pair, number | null, string]
type RawStock = [string, Pair, Row[], number[] | null]

export async function readStock(registry: Registry, index: number, at: string) {
  const raw = (await query(
    { ...registry, program: gatherProgram },
    gatherHeaders.Stock + '0' + index + registry.owner.slice(2),
    at,
    stockType,
  )) as RawStock
  if (raw[0] !== landProgram) throw Error('LAND_MISMATCH')
  return raw
}

export function resources(
  [, [wood, ore], rows]: RawStock,
  plots: Map<number, Plot>,
): ResourceStock {
  const changes = new Map(rows.map((r) => [r[0], r]))
  const sites = Array.from(plots, ([id, p]) => {
    const row = changes.get(id)
    const [w, o] = row?.[2] ?? [0, 0]
    const carry = hexToU8a(row?.[4] ?? '0x0000')
    if (w > p.wood || o > p.ore || carry.length !== 2) throw Error('INVALID_STOCK')
    return {
      x: p.x,
      z: p.z,
      owner: p.private ? p.discoverer : undefined,
      version: row?.[1] ?? 0,
      wood: p.wood - w,
      ore: p.ore - o,
      share: row?.[3] ?? null,
      carry: { wood: carry[0]!, ore: carry[1]! },
    }
  })
  return { inventory: { wood, ore }, sites }
}

export function distribution(site: ResourceSite, actor: string, action: GatherAction, n: number) {
  if (!Number.isInteger(n) || n < 0) throw Error('INVALID_AMOUNT')
  if (action === 'open' || action === 'close') {
    if (site.owner !== actor || n > (action === 'open' ? 99 : 0)) throw Error('INVALID_POLICY')
    return { collector: 0, proprietor: 0 }
  }
  if (!n || n > 10 || n > site[action]) throw Error('INVALID_AMOUNT')
  let proprietor = 0
  if (site.owner && site.owner !== actor) {
    if (site.share === null) throw Error('CLOSED')
    proprietor = Math.floor((n * site.share + site.carry[action]) / 100)
  }
  return { collector: n - proprietor, proprietor }
}

export function gatherCall(
  registry: Registry,
  index: number,
  id: number,
  version: number,
  action: GatherAction,
  n: number,
) {
  const kind = ['wood', 'ore', 'open', 'close'].indexOf(action)
  if (kind < 0) throw Error('INVALID_ACTION')
  const receipt = [id, version, kind, n]
  const payload =
    gatherHeaders.Act +
    u8aToHex(registry.api.createType('(u8,u16,u32,u8,u8)', [index, ...receipt]).toU8a()).slice(2)
  return { receipt, payload }
}
