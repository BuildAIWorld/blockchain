import { genesisHeaders as v9 } from './v9GenesisHeaders.js'
import { genesisHeaders } from './genesisHeaders.js'
import { birthHeaders as v9Birth } from './v9BirthHeaders.js'
import { birthHeaders } from './birthHeaders.js'
import { genesisHeaders as legacy } from './legacyGenesisHeaders.js'
import { birthHeaders as legacyBirth } from './legacyBirthHeaders.js'
import { worldPoint } from './worldGrid.js'
import { query, unit, type Registry } from './registry.js'
import { genesisHeaders as v11 } from './v11GenesisHeaders.js'
import { birthHeaders as v11Birth } from './v11BirthHeaders.js'
import { genesisHeaders as v12 } from './v12GenesisHeaders.js'
import { birthHeaders as v12Birth } from './v12BirthHeaders.js'

// Deployment version -> ledger and issuer state schemas. v9 predates Modules.
export function moduleSchemas(version: number): readonly [number, number] | undefined {
  switch (version) {
    case 11:
      return [8, 2]
    case 12:
      return [9, 3]
    case 13:
      return [10, 4]
    case 14:
      return [11, 4]
    case 15:
    case 16:
    case 17:
    case 18:
      return [12, 4]
    case 19:
      return [13, 4]
    case 20:
      return [16, 4]
    case 22:
      return [14, 4]
    case 23:
      return [17, 4]
  }
}

export function pricing(reg: Registry) {
  if (reg.deployment === 12) return v12
  if (reg.deployment !== undefined && reg.deployment >= 13 && moduleSchemas(reg.deployment))
    return genesisHeaders
  throw Error('UNSUPPORTED_DEPLOYMENT')
}
export function ledger(reg: Registry) {
  if (reg.deployment === 11) return v11
  return pricing(reg)
}
export function interfaces(version: number) {
  if (version === 8) return { calls: legacy, birth: legacyBirth }
  if (version === 9) return { calls: v9, birth: v9Birth }
  if (version === 11) return { calls: v11, birth: v11Birth }
  if (version === 12) return { calls: v12, birth: v12Birth }
  if (version >= 13 && moduleSchemas(version)) return { calls: genesisHeaders, birth: birthHeaders }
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
  deployment = 9,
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
    schema !== (deployment === 9 ? 6 : moduleSchemas(deployment)?.[0]) ||
    !schema ||
    metres !== 16 ||
    initialSide !== 256 ||
    cap !== 39765626880 ||
    grid !== 1 ||
    terrain !==
      (deployment === 20 || deployment === 23
        ? 3
        : deployment === 19 || deployment === 22
          ? 2
          : 1) ||
    wood !== cap * 16 ||
    ore !== cap * 8 ||
    catalog !== (deployment === 20 || deployment === 23 ? 2 : 1) ||
    models !== 24
  )
    throw Error('WORLD_MANIFEST')
  if (
    ![priority, window, ttl, version].every(Number.isSafeInteger) ||
    version < 1 ||
    version > 0xffffffff ||
    (version === 1
      ? BigInt(explore) !== unit / 100n ||
        [buy, birth, transfer].some((n) => BigInt(n) !== unit) ||
        priority !== 200 ||
        window !== 8 ||
        ttl !== 600
      : deployment < 12 ||
        [explore, buy, birth, transfer].some((n) => BigInt(n) % (unit / 100n) !== 0n) ||
        BigInt(explore) < unit / 100n ||
        BigInt(explore) > unit / 20n ||
        [buy, birth, transfer].some((n) => BigInt(n) < unit / 10n || BigInt(n) > 10n * unit) ||
        priority < 50 ||
        priority > 1000 ||
        window < 4 ||
        window > 32 ||
        ttl < 600 ||
        ttl > 2400) ||
    batch !== 4 ||
    players !== 8
  )
    throw Error('RULE_VERSION')
  return Object.freeze({
    world: worldKey(chain, root),
    schema,
    metres,
    initialSide,
    cap: Number(cap),
    grid,
    terrain: terrain as 1 | 2 | 3 | 4 | 5,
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

export async function readProtocol(registry: Registry, at: string, origin: string, deployment = 9) {
  const headers = deployment === 9 ? v9 : ledger({ ...registry, deployment })
  const manifest = (await query(
    registry,
    headers.Manifest,
    at,
    '((H256,H256),u16,(u16,u32,u64,u16,u16),(u64,u64),(u16,u32))',
  )) as Manifest
  const rules = (await query(
    registry,
    headers.Rules,
    at,
    '(u32,u128,u128,u128,u128,u32,u32,u32,u8,u8)',
  )) as Rules
  return validateProtocol(registry.api.genesisHash.toHex(), origin, manifest, rules, deployment)
}
