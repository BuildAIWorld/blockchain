// Only an explicitly pinned DEV directory may introduce a world. Never fall
// back to a default address, an unverified release, or an earlier deployment.
import type { ApiPromise, WsProvider } from '@polkadot/api'
import { hexToU8a, stringToU8a, u8aConcat, u8aToHex } from '@polkadot/util'
import { blake2AsHex } from '@polkadot/util-crypto'
import { worldId } from '@myaiworld/protocol'
import { VARA_LOCAL } from './config.js'
import { mapAbi } from './foundationTiles.js'
import { deployedCode } from './foundationHeaders.js'
import {
  archivedOrder,
  partitionCode,
  project,
  responseType,
  roundReply,
  roundType,
  unpack,
  validSites,
  validSurvey,
  type Survey,
  type ArchivedRound,
} from './foundationWire.js'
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
  '(H256,H256,[H256;11],H256,Option<(H256,[H256;2])>,H256,H128,H128,' +
  timingType +
  ',(u8,[(i32,i32);9]),(u32,u32,u32))'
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
  [number, [number, number][]],
  Survey,
]
export type Descriptor = [Spec, string, string[], number, number, [number, number]]
export type FoundationPin = { registry: string; world: string; survey?: Survey; centers?: [number, number][] }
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
  requireWorld(service > 0 && service <= 16)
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
  const [count, slots] = spec[9] ?? []
  requireWorld(
    Number.isInteger(count) &&
      slots?.length === 9 &&
      count >= 1 &&
      count <= 9 &&
      validSites(slots.slice(0, count)) &&
      slots.slice(count).every(([x, y]) => x === 0 && y === 0),
  )
  requireWorld(validSurvey(spec[10]) && (!pin.survey || spec[10].every((n, i) => n === pin.survey![i])))
  if (pin.centers) {
    requireWorld(
      count === pin.centers.length &&
        pin.centers.every(([x, y], i) => slots[i]![0] === x && slots[i]![1] === y),
    )
  }
  const salt = blake2AsHex(
    u8aConcat(stringToU8a('MAW/World/v6'), api.createType(specType, spec).toU8a()),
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
  validateFoundation(api, pin, data)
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
    const raw = <R extends Role>(role: R, key: Method<R>, type: string, args = '') => {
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
    const manifest = async () => {
      const m = (await raw(
        4,
        'Partitions.Manifest',
        '(u16,H256,Vec<(i32,i32)>,u32,u32,u32,H256)',
      )) as [number, string, unknown[], number, number, number, string]
      requireWorld(m[0] === mapAbi && m[1] === partitionCode)
      return m
    }
    const routes = new Map<number, Promise<string | null>>()
    const child = (program: string, index: number, type: string, args = '') =>
      simulate(() =>
        query(
          { api, ws, owner, program },
          '0x474d01103c5d448f0107218b0' + index + '000000' + args,
          hash,
          type,
        ),
      )
    const region = async (scope: number) => {
      const m = await manifest()
      if (scope < 2 ** 31 && m[2].length) throw Error('WORLD_STOCK_PENDING')
      const actor = (await raw(4, 'Partitions.Route', 'Option<H256>', encode('u32', scope))) as
        | string
        | null
      if (!actor) return null
      const vm = await api.at(hash)
      const record = (await vm.query.gearProgram!.programStorage!(actor)).toJSON() as {
        active?: { codeId: string; state: { initialized: null } }
      }
      requireWorld(
        record?.active?.codeId === partitionCode && record.active.state.initialized === null,
      )
      const d = (await child(actor, 3, '(H256,H256,u32,u32,u32,H256)')) as unknown[]
      requireWorld(d[0] === peers[4] && d[1] === world && d[2] === scope)
      return actor
    }
    const storage = async (scope: number, index: 1 | 2 | 5 | 6, type: string, args: string) => {
      if (!routes.has(scope)) routes.set(scope, region(scope))
      const actor = await routes.get(scope)
      if (!actor) return undefined
      const rows = await child(actor, index, type, args)
      requireWorld(rows !== null)
      return rows
    }
    const archive = async (round: number) => {
      const scope = 2 ** 31 + Math.floor((round - 1) / 128)
      const data = (await storage(scope, 5, 'Option<(H256,Bytes)>', encode('u32', round))) as
        | [string, string]
        | undefined
      requireWorld(data)
      const body = unpack(api, roundType, data[1]) as unknown as ArchivedRound
      requireWorld(body[0] === world && body[1] === round)
      return body
    }
    const rounds = new Map<number, Promise<ArchivedRound>>()
    const read = async <R extends Role>(role: R, key: Method<R>, type: string, args = '') => {
      if (
        role === 4 &&
        /^(WorldAtlas\.ClosedRound|Rounds\.(Inputs|Activity)|WorldActivity\.(Summary|Entries))$/.test(
          key,
        )
      ) {
        const input = hexToU8a('0x' + args)
        const view = new DataView(input.buffer, input.byteOffset, input.byteLength)
        const r = view.getUint32(0, true)
        if (r && r <= (await manifest())[5]) {
          if (!rounds.has(r)) rounds.set(r, archive(r))
          return roundReply(
            (await rounds.get(r))!,
            key,
            args.length > 8 ? view.getUint32(4, true) : 0,
          )
        }
      }
      const wire = responseType(key, type)
      const result = await raw(role, key, wire, args)
      if (
        result === null &&
        (role === 4 || role === 5) &&
        /^(Settlement\.(Receipt|OrderTerms|Order)|Operations\.PurchaseResult|WorldExploration\.Exploration)$/.test(
          key,
        )
      ) {
        const bytes =
          role === 4
            ? await raw(4, 'WorldRecords.Lookup', 'Option<Bytes>', args + '00')
            : await raw(5, 'Records.Lookup', 'Option<Bytes>', args + '0000000000000000')
        if (typeof bytes === 'string') return archivedOrder(api, role, bytes, key)
      }
      return project(key, result)
    }
    return { at: hash, read, raw, storage, encode, world, peers, owner }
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
