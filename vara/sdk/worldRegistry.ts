import { mobilityHeaders } from './genesisHeaders.js'
import { climateManifest } from './climate.js'
import { verifyGrid } from './surface.js'
import { query, type Registry } from './registry.js'
import {
  worldRegistryHeaders as root,
  skyHeaders,
  governanceHeaders,
} from './worldRegistryHeaders.js'
import { genesisHeaders as ledger } from './genesisHeaders.js'
import { birthHeaders as birth } from './birthHeaders.js'

export type CharterPin = { founder: string; committee: Pair; bond: Pair }
export type RegistryPin = {
  address: string
  code: string
  origin: string
  project: string
  charter?: CharterPin
}
type Mandate = [string, Pair, string, string, number, number, number, string, number]
export function checkMandate(expected: CharterPin | undefined, actual: Mandate | null) {
  if (!expected && actual === null) return
  const empty = '0x' + '00'.repeat(32)
  if (
    !expected ||
    !actual ||
    actual[0] !== expected.founder ||
    actual[0] === empty ||
    actual[3] === empty ||
    (actual[1].includes(empty)
      ? actual[1].some((seat) => seat !== empty) || actual[5] !== 1
      : new Set([actual[0], ...actual[1]]).size !== 3 || actual[1].includes(actual[3])) ||
    actual[1][0] !== expected.committee[0] ||
    actual[1][1] !== expected.committee[1] ||
    actual[2] !== expected.bond[0] ||
    actual[4] < 1 ||
    ![1, 2, 3].includes(actual[5])
  )
    throw Error('WORLD_CHARTER')
}
type Pair = [string, string]
type Descriptor = [string, Pair, Pair, string, Pair, number, number, number]
type Binding = [string, number, number, number]
export const genesisScope = [0, 1] as const
export function checkRegistration(
  pin: RegistryPin,
  network: string,
  program: string,
  issuer: string,
  codes: readonly string[],
  roles: readonly string[],
  start: number,
  descriptor: Descriptor,
  bindings: Binding[],
) {
  const [
    chain,
    [origin, endpoint],
    [worldCode, birthCode],
    project,
    [emergency, governance],
    partition,
    generation,
    since,
  ] = descriptor
  if (
    [pin.address, pin.code, pin.origin, pin.project].some(
      (id) => !/^0x[0-9a-f]{64}$/.test(id) || BigInt(id) === 0n,
    ) ||
    [program, issuer].includes(pin.address) ||
    codes.includes(pin.code) ||
    network !== chain ||
    origin !== program ||
    pin.origin !== origin ||
    issuer !== endpoint ||
    worldCode !== codes[0] ||
    birthCode !== codes[1] ||
    project !== pin.project ||
    emergency !== roles[0] ||
    governance !== roles[1] ||
    partition !== genesisScope[0] ||
    generation !== genesisScope[1] ||
    !start ||
    start !== since ||
    bindings.length !== 2 ||
    bindings.some(
      ([address, p, g, h]) =>
        address !== pin.address || p !== partition || g !== generation || h !== since,
    )
  )
    throw Error('WORLD_REGISTRATION')
}
export async function verifyRegistration(
  reg: Registry,
  at: string,
  issuer: string,
  codes: readonly string[],
  roles: readonly string[],
  start: number,
) {
  const pin = reg.root
  if (!pin) throw Error('MISSING_WORLD_REGISTRY')
  const [descriptor, world, endpoint, binding] = (await Promise.all([
    query(
      { ...reg, program: pin.address },
      root.Descriptor,
      at,
      '(H256,(H256,H256),(H256,H256),H256,(H256,H256),u32,u32,u32)',
    ),
    query(reg, ledger.Registration, at, '(H256,u32,u32,u32)'),
    query({ ...reg, program: issuer }, birth.Registration, at, '(H256,u32,u32,u32)'),
    query({ ...reg, program: issuer }, birth.Binding, at, '(H256,H128,u32)'),
  ])) as [Descriptor, Binding, Binding, [string, string, number]]
  if (binding[0] !== reg.program || binding[1] !== ledger.Enroll || binding[2] !== 24)
    throw Error('BINDING')
  checkRegistration(
    pin,
    reg.api.genesisHash.toHex(),
    reg.program,
    issuer,
    codes,
    roles,
    start,
    descriptor,
    [world, endpoint],
  )
  if (
    reg.deployment === 19 ||
    reg.deployment === 20 ||
    reg.deployment === 22 ||
    reg.deployment === 23
  )
    await verifyGrid(reg, at)
  if (reg.deployment !== undefined && reg.deployment >= 16) {
    const manifest = (await query(
      { ...reg, program: pin.address },
      skyHeaders.EnvironmentManifest,
      at,
      '((H256,H256),u16,u8,i32,(u32,u64),(u32,u32,u64),u64,[u64;4])',
      0,
      2,
    )) as SkyManifest
    checkSkyManifest(manifest, descriptor[0], reg.program, start, reg.deployment)
  }
  if (
    (reg.deployment === 22 || reg.deployment === 23) &&
    (await climateManifest(reg, at)).since !== start
  )
    throw Error('WORLD_CLIMATE')
  if (reg.deployment === 23) {
    const mandate = (await query(
      { ...reg, program: pin.address },
      governanceHeaders.Mandate,
      at,
      'Option<(H256,[H256;2],H256,H256,u32,u8,u32,H256,u32)>',
      0,
      5,
    )) as Mandate | null
    checkMandate(pin.charter, mandate)
    const type = '(u16,u16,u8,u16,u128,[u8;9])'
    const actual = await query(reg, mobilityHeaders.TravelManifest, at, type, 0, 7)
    const expected = reg.api.createType(type, [
      3,
      1,
      1,
      256,
      100000000,
      [10, 15, 30, 50, 30, 50, 80, 5, 15],
    ])
    if (!expected.eq(reg.api.createType(type, actual))) throw Error('TRAVEL_MANIFEST')
  }
  return [pin.address, pin.code] as const
}

// This is the rate of the environmental calendar only. Transaction heights
// and the chain timestamp of an event always stay in the original units.
export function clockPolicy(deployment: number) {
  switch (deployment) {
    case 16:
      return { version: 1, blocksPerDay: 28800 } as const
    case 18:
    case 19:
    case 20:
    case 22:
    case 23:
      return { version: 3, blocksPerDay: 560 } as const
    case 17:
      return { version: 2, blocksPerDay: 560 } as const
    default:
      throw Error('UNSUPPORTED_DEPLOYMENT')
  }
}

type SkyManifest = [
  Pair,
  number,
  number,
  number,
  [number, number],
  [number, number, number],
  number,
  [number, number, number, number],
]
export function checkSkyManifest(
  [
    [chain, origin],
    version,
    mask,
    equator,
    [since, epoch],
    [block, day, year],
    reference,
    starts,
  ]: SkyManifest,
  network: string,
  program: string,
  start: number,
  deployment = 16,
) {
  if (
    chain !== network ||
    origin !== program ||
    version !== clockPolicy(deployment).version ||
    mask !== 7 ||
    equator !== 81920 ||
    !start ||
    since !== start ||
    !Number.isSafeInteger(epoch) ||
    epoch < 0 ||
    (version < 3 && epoch === 0) ||
    block !== 3000 ||
    day !== 86400000 ||
    year !== 31556926080 ||
    reference !== (version === 3 ? 0 : 1774017960000) ||
    starts.length !== 4 ||
    starts.some((v, i) => v !== [0, 8012280000, 16103940000, 23868240000][i])
  )
    throw Error('WORLD_SKY')
}
