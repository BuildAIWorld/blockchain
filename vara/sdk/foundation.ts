// Only an explicitly pinned DEV directory may introduce a world. Never fall
// back to a default address, an unverified release, or an earlier deployment.
import type { ApiPromise, WsProvider } from '@polkadot/api'
import { hexToU8a, stringToU8a, u8aConcat, u8aToHex } from '@polkadot/util'
import { blake2AsHex } from '@polkadot/util-crypto'
import { worldId } from '@myaiworld/protocol'
import { VARA_LOCAL } from './config.js'
import { deployedCode } from './foundationHeaders.js'
import { query } from './registry.js'

export const timingType = '(u32,u32,u32,u32,u32,u128,u32,u32,u32,u32)'
export type Timing = [
  number,
  number,
  number,
  number,
  number,
  bigint | string | number,
  number,
  number,
  number,
  number,
]
export const defaultTiming: Timing = [6, 100, 16, 60, 300, 1_000_000_000_000n, 12, 1200, 120, 120]
export const specType =
  '(H256,H256,[H256;11],H256,Option<(H256,[H256;2])>,H256,H128,H128,' + timingType + ')'
export type Spec = [
  string,
  string,
  string[],
  string,
  [string, [string, string]] | null,
  string,
  string,
  string,
  Timing,
]
export type Descriptor = [Spec, string, string[], number, number, [number, number]]
export type FoundationPin = { registry: string; world: string }
export type Connection = {
  api: ApiPromise
  ws: WsProvider
  owner: string
  first?: string
  revalidate?: () => Promise<void>
}
export type Role = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10
type Method<R extends Role> = keyof (typeof deployedCode)[R]['headers'] & string
const zero = '0x' + '00'.repeat(32)
const digest = /^0x[0-9a-f]{64}$/
function requireWorld(value: unknown): asserts value {
  if (!value) throw Error('WORLD_BINDING')
}
export function selector<R extends Role>(role: R, key: Method<R>) {
  const { headers, services } = deployedCode[role]
  requireWorld(Object.hasOwn(headers, key))
  const service = (services as readonly string[]).indexOf(key.split('.')[0]!)
  requireWorld(service > 0 && service <= 14)
  return { header: (headers as Record<string, string>)[key]!, service: service as Route }
}
type Route = NonNullable<Parameters<typeof query>[5]>
export function foundationAbi(codes: readonly string[]) {
  requireWorld(codes.length === deployedCode.length)
  const rows = deployedCode.flatMap(({ codeId, headers }, role) => {
    if (role > 5 && codes[role] === zero) return []
    requireWorld(codes[role] === codeId)
    return [[role, headers]]
  })
  return blake2AsHex(JSON.stringify(rows))
}
export function validateFoundation(api: ApiPromise, pin: FoundationPin, descriptor: Descriptor) {
  const [spec, world, peers, mask, seen, clock] = descriptor
  const [network, nonce, codes, project, charter, abi, attest, grant, timing] = spec
  requireWorld(network === VARA_LOCAL && network === api.genesisHash.toHex())
  requireWorld(
    world === pin.world &&
      pin.registry === peers[0] &&
      digest.test(world) &&
      digest.test(pin.registry),
  )
  requireWorld(nonce !== zero && project !== zero && clock[0] > 0 && clock[1] > 0 && seen === mask)
  requireWorld(peers.length === 11 && abi === foundationAbi(codes))
  requireWorld(
    timing.length === 10 &&
      timing[0] > 0 &&
      timing[1] > timing[0] &&
      timing[2] > 0 &&
      timing[3] > 0 &&
      timing[4] > 0 &&
      BigInt(timing[5]) > 0n &&
      timing[6] > 0 &&
      timing[7] > 0 &&
      timing[8] > 0 &&
      timing[9] > 0,
  )
  requireWorld(
    attest === selector(0, 'Directory.Attest').header &&
      grant === selector(1, 'Registration.Grant').header,
  )
  const salt = blake2AsHex(
    u8aConcat(stringToU8a('MAW/World/v4'), api.createType(specType, spec).toU8a()),
  )
  requireWorld(
    world === salt && !!charter === (codes[7] !== zero) && (charter || codes[8] === zero),
  )
  let required = 0
  for (const [role, code] of codes.entries()) {
    if (code === zero) {
      requireWorld(peers[role] === zero)
      continue
    }
    required |= 1 << role
    const expected = blake2AsHex(
      u8aConcat(stringToU8a('program_from_user'), hexToU8a(code), hexToU8a(salt)),
    )
    requireWorld(peers[role] === expected && expected !== project)
  }
  requireWorld(required === mask)
}

// Contract simulation consumes one runtime instance per request. Bound all
// callers sharing this connection, even when they open multiple snapshots.
export function simulationQueue() {
  let running = 0
  const waiting: (() => void)[] = []
  return async function schedule<T>(job: () => Promise<T>): Promise<T> {
    if (running === 4) await new Promise<void>((resolve) => waiting.push(resolve))
    else running++
    try {
      return await job()
    } finally {
      const next = waiting.shift()
      if (next) next()
      else running--
    }
  }
}

export async function openFoundation(connection: Connection, pin: FoundationPin) {
  requireWorld(worldId(-524288, -524288) === 0 && worldId(0, 0) === 2 ** 39 + 2 ** 19)
  const { api, ws, owner } = connection
  const { registry, world } = pin
  requireWorld(
    digest.test(registry) && registry !== zero && digest.test(world) && digest.test(owner),
  )
  requireWorld(
    api.genesisHash.toHex() === VARA_LOCAL &&
      (await api.rpc.system.chainType()).toString() === 'Development',
  )
  const finalized = async () => (await api.rpc.chain.getFinalizedHead()).toHex()
  const at = await finalized()
  const directory = selector(0, 'Directory.Descriptor')
  const data = (await query(
    { api, ws, owner, program: registry },
    directory.header,
    at,
    '(' + specType + ',H256,[H256;11],u16,u16,(u32,u64))',
    0,
    directory.service,
  )) as Descriptor
  validateFoundation(api, { registry, world }, data)
  const [spec, , actors, , , [start, timestamp]] = data
  const peers = Object.freeze([...actors])
  const simulate = simulationQueue()
  const view = await api.at(at)
  const slots = peers.flatMap((id, i) => (id === zero ? [] : [i]))
  const records = await view.query.gearProgram!.programStorage!.multi(slots.map((i) => peers[i]!))
  await Promise.all(
    peers.map(async (program, i) => {
      if (program === zero) return
      const storage = records[slots.indexOf(i)]!
      const result = storage.toJSON() as {
        active?: { codeId: string; state?: { initialized: null } }
      } | null
      requireWorld(
        result?.active?.codeId === spec[2][i] && result?.active?.state?.initialized === null,
      )
      if (!i) return
      const desc = selector(1, 'Registration.Descriptor')
      const binding = (await simulate(() =>
        query(
          { api, ws, owner, program },
          desc.header,
          at,
          '(H256,u8,H256,(u32,u64))',
          0,
          desc.service,
        ),
      )) as [string, number, string, [number, number]]
      requireWorld(
        binding[0] === world &&
          binding[1] === i &&
          binding[2] === registry &&
          binding[3][0] === start &&
          binding[3][1] === timestamp,
      )
    }),
  )
  const grid = selector(4, 'WorldGrid.GridManifest')
  const [identity, version, min, max, chunk, region, writer] = (await query(
    { api, ws, owner, program: peers[4]! },
    grid.header,
    at,
    '((H256,H256),u16,i32,i32,u16,u16,u32)',
    0,
    grid.service,
  )) as [[string, string], number, number, number, number, number, number]
  requireWorld(
    identity[0] === VARA_LOCAL &&
      identity[1] === registry &&
      version === 2 &&
      min === -524288 &&
      max === 524287 &&
      chunk === 64 &&
      region === 1024 &&
      writer === 0,
  )
  function target<R extends Role>(role: R, key: Method<R>, args = '') {
    const program = peers[role]
    requireWorld(program && program !== zero && /^(?:[a-f0-9]{2})*$/.test(args))
    const { header, service } = selector(role, key)
    return { program, payload: header + args, service }
  }
  const encode = (type: string, input: unknown) =>
    u8aToHex(api.createType(type, input).toU8a()).slice(2)
  const snapshot = async (pinned?: string) => {
    const final = await finalized()
    const hash = (pinned ?? final) as `0x${string}`
    if (pinned !== undefined && pinned !== final) {
      requireWorld(digest.test(pinned))
      const [before, head] = await Promise.all([
        api.rpc.chain.getHeader(hash),
        api.rpc.chain.getHeader(final),
      ])
      requireWorld(
        before.number.toNumber() <= head.number.toNumber() &&
          (await api.rpc.chain.getBlockHash(before.number.toNumber())).toHex() === hash,
      )
      const view = await api.at(hash)
      requireWorld(Number((await view.query.gear!.blockNumber!()).toString()) >= start)
    }
    const cache = new Map<string, ReturnType<typeof query>>()
    const read = <R extends Role>(role: R, key: Method<R>, type: string, args = '') => {
      const { program, payload, service } = target(role, key, args)
      const id = JSON.stringify([role, key, args, type])
      let result = cache.get(id)
      if (!result) {
        result = simulate(() => query({ api, ws, owner, program }, payload, hash, type, 0, service))
        cache.set(id, result)
        result.catch(() => cache.delete(id))
      }
      return result.then((value) => structuredClone(value))
    }
    return { at: hash, read, encode, world, peers, owner }
  }
  return {
    world,
    registry,
    owner,
    peers,
    start,
    timestamp,
    at,
    project: spec[3],
    charter: spec[4],
    timing: Object.freeze(spec[8]),
    target,
    encode,
    snapshot,
  }
}
export type Foundation = Awaited<ReturnType<typeof openFoundation>>
export type Snapshot = Awaited<ReturnType<Foundation['snapshot']>>
