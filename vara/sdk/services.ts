import { blake2AsHex } from '@polkadot/util-crypto'
import { hexToU8a, stringToU8a, u8aConcat, u8aToHex } from '@polkadot/util'
import { query, unit, type Registry } from './registry.js'
import {
  admissionHeaders as admission,
  governanceHeaders as governance,
  officeHeaders as office,
} from './worldRegistryHeaders.js'
import { tradeHeaders as trade } from './genesisHeaders.js'
import {
  workshopHeaders as craft,
  productionHeaders as prod,
  successionHeaders as succession,
} from './workshopHeaders.js'
import { bondHeaders as stake } from './bondHeaders.js'
import { checkMandate, genesisScope } from './worldRegistry.js'
import { issuedAsset } from './business.js'
import { editionOf } from './catalog.js'
type ServiceSnapshot = {
  program: string
  owner?: string
  at: string
  block: number
  wood: number
  person?: { serial: number; controllerVersion?: bigint }
  protocol?: { rules: { version: number } }
  transfers: { outgoing?: unknown }
  lifecycle?: { phase: number }
}

const zero = '0x' + '00'.repeat(32)
const workshopCode = '0x0d7d307bd29437bbd1e47804ed4578a9836f344b56574bff0c9c554cf1e6c994'
const manifest = blake2AsHex('MAW/workshop/1:wood=2;cap=2;cycle=10;units=32')
const equal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
type Id = number | string
type Seal = [string, string, string, number]
type State = [
  string,
  boolean,
  [string, string, number, number] | null,
  [string, string] | null,
  Seal | null,
]
type Grant = [[string, [number, number, number], [Id, Id], Id], Id, Id, number, number]
type Proposal = [string, string, string, [number, number, number], [Id, Id], Id, boolean, boolean]
type Order = [Id, Id, Id, number, number, number, number]
type Current = [string, number, Id | null, Id]
type Change = [number, string, string, number, boolean, number, number, number, number]
export type ServiceAction = 'reserve' | 'release' | 'make' | 'collect' | 'lock' | 'withdraw'

function encoded(reg: Registry, type: string, data: unknown) {
  return u8aToHex(reg.api.createType(type, data).toU8a()).slice(2)
}
function key(reg: Registry, id: Id) {
  if (BigInt(id) < 1n || BigInt(id) >= 1n << 64n) throw Error('ORDER_ID')
  return encoded(reg, 'u64', id)
}
async function checkedState(reg: Registry, at: string, address: string) {
  const api = await reg.api.at(at)
  const code = (await api.query.gearProgram!.programStorage!(address)).toJSON() as {
    active?: { codeId: string; state?: { initialized: null } }
  } | null
  if (code?.active?.codeId !== workshopCode || code.active.state?.initialized !== null)
    throw Error('WORLD_CODE')
  const shop = { ...reg, program: address }
  const [policy, state] = await Promise.all([
    query(shop, prod.Policy, at, '(H256,H256,u64,u32,u32)', 0, 2),
    query(
      shop,
      succession.State,
      at,
      '(H256,bool,Option<(H256,H256,u32,u32)>,Option<(H256,H256)>,Option<(H256,H256,H256,u32)>)',
      0,
      3,
    ) as Promise<State>,
  ])
  if (!equal(policy, [reg.root!.address, reg.program, 1, 10, 32])) throw Error('WORKSHOP_POLICY')
  return state
}

export async function productionWriter(
  reg: Registry,
  at: string,
  original: string,
  governed: boolean,
) {
  const state = await checkedState(reg, at, original)
  if (state[0] !== zero) throw Error('WORKSHOP_ORIGIN')
  const writer = governed
    ? ((await query(
        { ...reg, program: reg.root!.address },
        governance.Writer,
        at,
        'Option<(H256,u32,Option<(H256,H256,H256,u32)>)>',
        0,
        5,
      )) as [string, number, Seal | null] | null)
    : ([original, 1, null] as const)
  if (!writer) throw Error('WORKSHOP_WRITER')
  if (writer[1] === 1 && writer[0] === original && !writer[2]) {
    if (state[4]) return { phase: 'sealed' } as const
    if (state[2] || !state[1]) return { phase: 'pending' } as const
    return { phase: 'live', address: original } as const
  }
  const [address, generation, seal] = writer
  if (
    generation !== 2 ||
    state[1] ||
    !seal ||
    !equal(seal, state[4]) ||
    seal[1] !== address ||
    address === original
  )
    throw Error('WORKSHOP_SEAL')
  const next = await checkedState(reg, at, address)
  if (next[0] !== original) throw Error('WORKSHOP_PREDECESSOR')
  if (!next[1]) return { phase: 'registered' } as const
  if (!equal(next[4], seal)) throw Error('WORKSHOP_ACTIVATION')
  return { phase: 'live', address } as const
}

export async function assertReleased(reg: Registry, at: string, serial: number) {
  if (reg.deployment !== 23) return
  const last = BigInt(
    (await query(reg, trade.LatestOrder + key(reg, serial), at, 'u64', 0, 5)) as Id,
  )
  if (!last) return
  const row = (await query(
    reg,
    trade.TradeOrder + key(reg, String(last)),
    at,
    'Option<(u64,u64,u64,u32,u32,u8,u32)>',
    0,
    5,
  )) as Order | null
  if (!row || BigInt(row[1]) !== BigInt(serial) || ![2, 3].includes(row[5]))
    throw Error('ORDER_HELD')
}

export async function residentServices(reg: Registry, s: ServiceSnapshot, lookup?: string) {
  if (
    reg.deployment !== 23 ||
    !reg.root ||
    reg.root.origin !== reg.program ||
    s.program !== reg.program ||
    !s.owner ||
    reg.owner !== s.owner
  )
    throw Error('UNSUPPORTED_DEPLOYMENT')
  const { at, person } = s
  const root = { ...reg, program: reg.root.address }
  const issuer = key(reg, 1)
  const [mandate, proposal, grant] = await Promise.all([
    query(
      root,
      governance.Mandate,
      at,
      'Option<(H256,[H256;2],H256,H256,u32,u8,u32,H256,u32)>',
      0,
      5,
    ) as Promise<Parameters<typeof checkMandate>[1]>,
    query(
      root,
      admission.Proposal + issuer,
      at,
      'Option<(H256,H256,H256,(u32,u32,u32),[u64;2],u64,bool,bool)>',
      0,
      4,
    ) as Promise<Proposal | null>,
    query(
      reg,
      trade.Issuer + issuer,
      at,
      'Option<((H256,(u32,u32,u32),[u64;2],u64),u64,u64,u32,u32)>',
      0,
      5,
    ) as Promise<Grant | null>,
  ])
  checkMandate(reg.root.charter, mandate)
  async function officeAt(role: number) {
    const current = (await query(
      root,
      office.Current + encoded(reg, 'u8', role),
      at,
      'Option<(H256,u32,Option<u64>,u64)>',
      0,
      7,
    )) as Current | null
    if (!current) return
    const [holder, epoch, pending] = current
    const change =
      pending === null
        ? null
        : ((await query(
            root,
            office.Change + key(reg, pending),
            at,
            'Option<(u8,H256,H256,u32,bool,u32,u32,u8,u32)>',
            0,
            7,
          )) as Change | null)
    if (
      pending !== null &&
      (!change ||
        change[0] !== role ||
        change[1] !== holder ||
        change[3] !== epoch ||
        change[7] !== 0 ||
        change[6] - change[5] !== 94)
    )
      throw Error('WORLD_OFFICE')
    return { role, holder, epoch, pending, change }
  }
  async function charterAt() {
    if (!mandate) return
    const [tech, lead, bond, voter] = await Promise.all([
      officeAt(1),
      officeAt(2),
      query(
        { ...reg, program: mandate[2] },
        stake.Position + reg.owner.slice(2),
        at,
        'Option<(u32,u32)>',
      ) as Promise<[number, number] | null>,
      person
        ? (query(
            root,
            governance.Voter + key(reg, person.serial),
            at,
            'Option<(H256,u64,u32,u32)>',
            0,
            5,
          ) as Promise<[string, Id, number, number] | null>)
        : null,
    ])
    if (
      !tech ||
      tech.holder !== mandate[3] ||
      tech.epoch !== mandate[4] ||
      (mandate[5] === 1) !== !!lead ||
      (bond && bond[1] - bond[0] !== 300)
    )
      throw Error('WORLD_OFFICE')
    return {
      stage: mandate[5],
      tech,
      lead,
      bond,
      bondProgram: mandate[2],
      bondAmount: unit,
      bondBlocks: 300,
      voter,
      delivery: mandate[6],
      term: mandate[8],
    }
  }
  const charter = await charterAt()
  async function workshopAt() {
    if (!proposal || !grant) return
    const [code, salt, shop, edition, cost, limit, bound, revoked] = proposal
    const seed = blake2AsHex(
      u8aConcat(
        stringToU8a('MAW/Issuer/v1'),
        hexToU8a(reg.program),
        hexToU8a('0x' + encoded(reg, 'u32', 1)),
      ),
    )
    const address = blake2AsHex(
      u8aConcat(stringToU8a('program_from_user'), hexToU8a(workshopCode), hexToU8a(seed)),
    )
    const entry = await editionOf(reg, at, 10, 1, 1)
    if (
      !bound ||
      code !== workshopCode ||
      salt !== seed ||
      shop !== address ||
      !equal([edition, cost, limit], [[10, 1, 1], [2, 0], 2]) ||
      !equal(grant[0], [shop, edition, cost, limit]) ||
      !grant[3] ||
      Number(grant[1]) + Number(grant[2]) > 2 ||
      entry?.publisher !== root.program ||
      entry.digest !== manifest
    )
      throw Error('WORKSHOP_GRANT')
    const writer = await productionWriter(reg, at, shop, !!charter)
    const latest = person
      ? String(
          BigInt(
            (await query(reg, trade.LatestOrder + key(reg, person.serial), at, 'u64', 0, 5)) as Id,
          ),
        )
      : '0'
    const selected = lookup || latest
    async function readOrder() {
      if (!person || selected === '0') return
      const order = (await query(
        reg,
        trade.TradeOrder + key(reg, selected),
        at,
        'Option<(u64,u64,u64,u32,u32,u8,u32)>',
        0,
        5,
      )) as Order | null
      if (
        !order ||
        BigInt(order[0]) !== 1n ||
        BigInt(order[1]) !== BigInt(person.serial) ||
        ![1, 2, 3].includes(order[5])
      )
        throw Error('ORDER_ID')
      const issued = order[5] === 2 ? await issuedAsset(reg, at, BigInt(selected)) : null
      if (
        issued &&
        (issued.controller !== reg.owner ||
          issued.version !== person.controllerVersion ||
          issued.program !== shop)
      )
        throw Error('INCONSISTENT_ISSUE')
      const source =
        issued && writer.address
          ? ((await query(
              { ...reg, program: writer.address },
              prod.Source + key(reg, selected),
              at,
              'Option<(u64,u32,u32,u32)>',
              0,
              2,
            )) as [Id, number, number, number] | null)
          : null
      if (
        source &&
        (BigInt(source[0]) !== BigInt(person.serial) || source[1] > s.block || source[3] > 32)
      )
        throw Error('WORKSHOP_SOURCE')
      const period = source ? Math.floor((s.block - source[1]) / 10) : 0
      return {
        serial: selected,
        epoch: BigInt(order[2]),
        start: order[3],
        until: order[4],
        state: order[5],
        end: order[6],
        source,
        period,
        asset: issued?.id,
      }
    }
    const order = await readOrder()
    const balance =
      person && writer.address
        ? BigInt(
            (await query(
              { ...reg, program: writer.address },
              prod.Balance + key(reg, person.serial),
              at,
              'u128',
              0,
              2,
            )) as Id,
          )
        : undefined
    return {
      shop,
      cycle: 10,
      limit: 32,
      held: Number(grant[1]),
      issued: Number(grant[2]),
      since: grant[3],
      revoked: grant[4],
      closed: revoked || !!grant[4],
      writer,
      latest,
      order,
      balance,
    }
  }
  const workshop = await workshopAt()
  return {
    charter,
    workshop,
    block: s.block,
    actor: reg.owner,
    version: person?.controllerVersion,
    resident: person?.serial,
    rules: s.protocol?.rules.version,
    wood: s.wood,
    locked: !!s.transfers.outgoing || s.lifecycle?.phase !== 0,
  }
}

export type Services = Awaited<ReturnType<typeof residentServices>>
export function actions(state: Services): ServiceAction[] {
  const { charter, workshop: w, block, version, resident, locked } = state
  const list: ServiceAction[] = []
  if (locked) return list
  if (charter && charter.bondAmount > 0n && charter.bondBlocks > 0) {
    if (!charter.bond) list.push('lock')
    else if (block >= charter.bond[1]) list.push('withdraw')
  }
  if (!w || !resident || !version) return list
  const { order, writer } = w
  if (order?.state === 1) list.push('release')
  if (!writer.address) return list
  if (order?.state === 2) {
    if (!order.source && writer.address === w.shop) list.push('make')
    if (order.source && order.period > order.source[2] && order.source[3] < w.limit)
      list.push('collect')
  }
  if (!w.closed && writer.address === w.shop) {
    if (order?.state === 1 && order.epoch === version && block < order.until) list.push('make')
    if (
      (!order || order.serial === w.latest) &&
      order?.state !== 1 &&
      w.held + w.issued < 2 &&
      BigInt(state.wood) >= 2n
    )
      list.push('reserve')
  }
  return list
}

export function serviceCall(reg: Registry, state: Services, action: ServiceAction, until: number) {
  if (!actions(state).includes(action)) throw Error('SERVICE_UNAVAILABLE')
  const { charter, workshop: w, version, resident, rules } = state
  const call = (endpoint: string, payload: string, value = 0n, gas = 55000000000) => ({
    endpoint,
    payload,
    value,
    gas,
  })
  if (action === 'lock' || action === 'withdraw')
    return call(
      charter!.bondProgram,
      action === 'lock' ? stake.Lock : stake.Withdraw,
      action === 'lock' ? charter!.bondAmount : 0n,
      10000000000,
    )
  if (action === 'reserve') {
    if (until <= state.block || until > state.block + 120) throw Error('QUOTE_CHANGED')
    return call(
      reg.program,
      trade.Reserve +
        encoded(reg, '(u64,u64,(u64,u32),u64,u32,(u32,u32))', [
          1,
          resident,
          [version, rules],
          w!.latest,
          until,
          genesisScope,
        ]),
    )
  }
  const order = w!.order!
  if (action === 'release') return call(reg.program, trade.Release + key(reg, order.serial))
  if (action === 'make')
    return call(w!.shop, craft.Make + encoded(reg, '(u64,u64)', [order.serial, version]))
  return call(
    w!.writer.address!,
    prod.Collect + encoded(reg, '(u64,u64,u32)', [order.serial, version, order.period]),
  )
}
