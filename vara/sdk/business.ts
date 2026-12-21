import { u8aToHex } from '@polkadot/util'
import { editionOf } from './catalog.js'
import { genesisHeaders, tradeHeaders } from './genesisHeaders.js'
import { worldKey } from './protocol.js'
import { query, type Registry } from './registry.js'

type Id = string | number
type Order = [Id, Id, Id, number, number, number, number]
type Grant = [[string, [number, number, number], [Id, Id], Id], Id, Id, number, number]

function positive(n: bigint) {
  if (typeof n !== 'bigint' || n < 1n || n >= 1n << 64n) throw Error('ISSUED_ID')
  return n
}

export function issuedKey(
  world: ReturnType<typeof worldKey>,
  category: number,
  issuer: bigint,
  serial: bigint,
) {
  const [chain, origin] = world.split('/')
  if (!chain || !origin || worldKey(chain, origin) !== world) throw Error('WORLD_ID')
  if (!Number.isInteger(category) || category <= 9 || category > 0xffffffff)
    throw Error('ISSUED_CATEGORY')
  return [world, category, positive(issuer), positive(serial)].join('/')
}

// Resolve the canonical receipt, pinned edition and current controller at ONE
// finalized block. A revoked grant does not invalidate an existing item.
export async function issuedAsset(reg: Registry, at: string, serial: bigint) {
  if (
    (reg.deployment !== 20 && reg.deployment !== 22 && reg.deployment !== 23) ||
    reg.root?.origin !== reg.program ||
    !reg.root
  )
    throw Error('UNSUPPORTED_DEPLOYMENT')
  positive(serial)
  const world = worldKey(reg.api.genesisHash.toHex(), reg.root.origin)
  const key = (n: bigint) => u8aToHex(reg.api.createType('u64', positive(n)).toU8a()).slice(2)
  const order = (await query(
    reg,
    tradeHeaders.TradeOrder + key(serial),
    at,
    'Option<(u64,u64,u64,u32,u32,u8,u32)>',
    0,
    5,
  )) as Order | null
  if (!order || order[5] !== 2) return null
  const issuer = BigInt(order[0]),
    resident = BigInt(order[1])
  const [grant, control] = await Promise.all([
    query(
      reg,
      tradeHeaders.Issuer + key(issuer),
      at,
      'Option<((H256,(u32,u32,u32),[u64;2],u64),u64,u64,u32,u32)>',
      0,
      5,
    ) as Promise<Grant | null>,
    query(reg, genesisHeaders.Controller + key(resident), at, 'Option<(H256,u64)>') as Promise<
      [string, Id] | null
    >,
  ])
  if (
    !grant ||
    !control ||
    BigInt(control[1]) < BigInt(order[2]) ||
    !grant[3] ||
    grant[3] > order[3] ||
    order[6] < order[3] ||
    order[6] >= order[4] ||
    (grant[4] && grant[4] < order[6]) ||
    BigInt(grant[2]) === 0n
  )
    throw Error('INCONSISTENT_ISSUE')
  const [program, [category, number, revision]] = grant[0]
  const id = issuedKey(world, category, issuer, serial)
  const edition = await editionOf(reg, at, category, number, revision)
  if (!edition) throw Error('MISSING_EDITION')
  return {
    id,
    program,
    category,
    number,
    revision,
    digest: edition.digest,
    issuedAt: order[6],
    resident,
    controller: control[0],
    version: BigInt(control[1]),
  }
}
