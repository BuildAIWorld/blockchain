import { genesisHeaders } from './genesisHeaders.js'
import { birthHeaders } from './birthHeaders.js'
import { genesisHeaders as legacy } from './legacyGenesisHeaders.js'
import { birthHeaders as legacyBirth } from './legacyBirthHeaders.js'
import { worldPoint } from './worldGrid.js'
import { query, unit, type Registry } from './registry.js'

export function interfaces(version: number) {
  if (version === 8) return { calls: legacy, birth: legacyBirth }
  if (version === 9) return { calls: genesisHeaders, birth: birthHeaders }
  throw Error('UNSUPPORTED_DEPLOYMENT')
}

// Canonical identity is (network genesis, immutable world origin, kind, local id).
// Active program addresses remain part of transaction and receipt scopes only.
const hash = /^0x[\da-f]{64}$/
export function worldKey(network: string, origin: string) {
  if (![network, origin].every((v) => hash.test(v) && BigInt(v) !== 0n)) throw Error('WORLD_ID')
  return `${network}/${origin}` as const
}
export const objectKinds = Object.freeze({
  resident: 1,
  plot: 2,
  resource: 3,
  country: 4,
  city: 5,
  passport: 6,
  building: 7,
  creation: 8,
  organization: 9,
} as const)
export function objectKey(
  world: ReturnType<typeof worldKey>,
  kind: keyof typeof objectKinds,
  id: number | bigint,
) {
  const [network, origin] = world.split('/')
  if (!network || !origin || worldKey(network, origin) !== world) throw Error('WORLD_ID')
  if (
    !Object.hasOwn(objectKinds, kind) ||
    (typeof id !== 'number' && typeof id !== 'bigint') ||
    (typeof id === 'number' && !Number.isSafeInteger(id)) ||
    id < 0 ||
    BigInt(id) >= 1n << 64n ||
    (BigInt(id) === 0n && kind !== 'plot' && kind !== 'resource')
  )
    throw Error('OBJECT_ID')
  if (kind === 'plot') worldPoint(Number(id))
  return `${world}/${objectKinds[kind]}/${id}` as const
}
export const pageV9 = 'Vec<(u64,(H256,u64),(H256,u64),bool,i8,u32,u32,u32,u32,bool,[u32;2],u8)>'
export const receiptV9 = 'Option<(u8,u8,u32,Vec<u64>,u128,u128,u32)>'
type Manifest = [
  [string, string],
  number,
  [number, number, number, number, number],
  [number, number],
  [number, number],
]
type Rules = [
  number,
  string | number,
  string | number,
  string | number,
  string | number,
  number,
  number,
  number,
  number,
  number,
]

export function validateProtocol(
  network: string,
  origin: string,
  manifest: Manifest,
  rules: Rules,
) {
  const [
    [chain, root],
    schema,
    [metres, initialSide, cap, grid, terrain],
    [wood, ore],
    [catalog, models],
  ] = manifest
  const [version, explore, buy, birth, transfer, priority, window, ttl, batch, players] = rules
  if (
    chain !== network ||
    root !== origin ||
    schema !== 6 ||
    metres !== 16 ||
    initialSide !== 256 ||
    cap !== 39765626880 ||
    grid !== 1 ||
    terrain !== 1 ||
    wood !== cap * 16 ||
    ore !== cap * 8 ||
    catalog !== 1 ||
    models !== 24
  )
    throw Error('WORLD_MANIFEST')
  if (
    version !== 1 ||
    BigInt(explore) !== unit / 100n ||
    [buy, birth, transfer].some((n) => BigInt(n) !== unit) ||
    priority !== 200 ||
    window !== 8 ||
    ttl !== 600 ||
    batch !== 4 ||
    players !== 8
  )
    throw Error('RULE_VERSION')
  return Object.freeze({
    world: worldKey(chain, root),
    schema,
    metres,
    initialSide,
    cap,
    grid,
    terrain,
    wood,
    ore,
    catalog,
    models,
    rules: Object.freeze({
      version,
      explore: BigInt(explore),
      buy: BigInt(buy),
      birth: BigInt(birth),
      transfer: BigInt(transfer),
      priority,
      window,
      ttl,
      batch,
      players,
    }),
  })
}

export async function readProtocol(registry: Registry, at: string, origin: string) {
  const manifest = (await query(
    registry,
    genesisHeaders.Manifest,
    at,
    '((H256,H256),u16,(u16,u32,u64,u16,u16),(u64,u64),(u16,u32))',
  )) as Manifest
  const rules = (await query(
    registry,
    genesisHeaders.Rules,
    at,
    '(u32,u128,u128,u128,u128,u32,u32,u32,u8,u8)',
  )) as Rules
  return validateProtocol(registry.api.genesisHash.toHex(), origin, manifest, rules)
}
