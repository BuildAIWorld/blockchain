import { ledger, moduleSchemas, pricing, receiptV9 } from './protocol.js'
import { query, type Registry } from './registry.js'
import { u8aToHex } from '@polkadot/util'

type Amount = number | string
type Message = [string, number]
type Payment = [number, string, Amount, number, Message | null]
type Order = [string, number, Amount, Message | null, Amount, Payment[]]
type Supply = [number, number, number, number, number, number, number, number]
type Title = [number, number, number, number, number, number, Amount, number, number]
type Stock = [number, number]
type EstateOrder = [
  number,
  number,
  Amount,
  number,
  number,
  Amount,
  number,
  Stock,
  [number, number],
  number,
  Stock,
  boolean,
]
function encode(reg: Registry, type: string, args: unknown) {
  return u8aToHex(reg.api.createType(type, args).toU8a()).slice(2)
}
export async function money(reg: Registry, at: string) {
  const values = (await query(
    reg,
    ledger(reg).Money,
    at,
    '(u128,u128,u128,u128,u128,u128,u128)',
  )) as Amount[]
  const [received, pending, due, projectSent, refundSent, locked, verifiedBurn] = values.map(
    BigInt,
  ) as [bigint, bigint, bigint, bigint, bigint, bigint, bigint]
  if (received !== pending + due + projectSent + refundSent + locked + verifiedBurn)
    throw Error('FUNDS_UNBALANCED')
  return {
    received,
    pending,
    due,
    projectSent,
    refundSent,
    locked,
    verifiedBurn,
  }
}

export function reconcileSupply(
  rows: Supply[],
  catalogue: [number, string, number, string, number, boolean][],
) {
  if (rows.length !== 2 || catalogue.length !== rows.length) throw Error('RESOURCE_REGISTRY')
  return rows.map(([id, total, pool, ground, inventory, escrow, installed, spent], i) => {
    const entry = catalogue[i]
    if (
      !entry ||
      id !== i ||
      entry[0] !== id ||
      entry[1] !== ['wood', 'ore'][id] ||
      entry[2] !== 1 ||
      entry[3] !== 'unit' ||
      entry[4] !== total ||
      entry[5]
    )
      throw Error('RESOURCE_REGISTRY')
    if (total !== pool + ground + inventory + escrow + installed + spent)
      throw Error('RESOURCE_UNBALANCED')
    return {
      id,
      name: entry[1],
      kind: entry[2],
      unit: entry[3],
      renewable: entry[5],
      total,
      pool,
      ground,
      inventory,
      escrow,
      installed,
      spent,
    }
  })
}
export async function supply(reg: Registry, at: string) {
  const [rows, catalogue] = await Promise.all([
    query(reg, ledger(reg).Supply, at, 'Vec<(u8,u64,u64,u64,u64,u64,u64,u64)>'),
    query(reg, ledger(reg).Resources, at, 'Vec<(u8,Text,u8,Text,u64,bool)>'),
  ])
  return reconcileSupply(rows as Supply[], catalogue as Parameters<typeof reconcileSupply>[1])
}
export async function title(reg: Registry, at: string, id: number) {
  const row = (await query(
    reg,
    ledger(reg).Title + encode(reg, 'u64', id),
    at,
    'Option<(i8,u8,u64,u64,u64,u8,u64,u64,u64)>',
  )) as Title | null
  if (!row) return null
  const [elevation, usage, owner, jurisdiction, user, restrictions, version, fixture, order] = row
  return {
    id,
    elevation,
    usage,
    owner,
    jurisdiction,
    user,
    restrictions,
    revision: BigInt(version),
    fixture,
    order,
  }
}
export async function estateOrder(reg: Registry, at: string, id: number) {
  const row = (await query(
    reg,
    ledger(reg).EstateOrder + encode(reg, 'u64', id),
    at,
    'Option<(u64,u64,u64,u32,u64,u64,u64,[u64;2],(u16,u16),u8,[u64;2],bool)>',
  )) as EstateOrder | null
  if (!row) return null
  const [
    plot,
    owner,
    version,
    until,
    buyer,
    epoch,
    kind,
    input,
    [rate, rule],
    outcome,
    recovered,
    demolished,
  ] = row
  return {
    id,
    plot,
    owner,
    revision: BigInt(version),
    until,
    buyer,
    buyerEpoch: BigInt(epoch),
    kind,
    input,
    rate,
    rule,
    outcome,
    recovered,
    demolished,
  }
}

type EvidenceEvent = {
  section: string
  method: string
  data: ArrayLike<{ toHex(): string; toJSON(): unknown }>
}
export function creditIndex(
  events: EvidenceEvent[],
  bank: string,
  program: string,
  recipient: string,
  value: bigint,
  id: string,
) {
  return events.findIndex(({ section, method, data }, i) => {
    if (section !== 'gear' || method !== 'UserMessageSent' || data[1]?.toJSON() !== null)
      return false
    const msg = data[0]?.toJSON() as {
      id: string
      source: string
      destination: string
      value: Amount
    }
    if (
      msg.id !== id ||
      msg.source !== program ||
      msg.destination !== recipient ||
      BigInt(msg.value) !== value
    )
      return false
    // Require the matching immediate bank credit. Never reuse an unrelated transfer in the block.
    const prior = events[i - 1]
    return (
      prior?.section === 'balances' &&
      prior.method === 'Transfer' &&
      prior.data[0]?.toHex() === bank &&
      prior.data[1]?.toHex() === recipient &&
      BigInt(prior.data[2]!.toHex()) === value
    )
  })
}

// Gear height can lag the native chain. Search finalized blocks only, with a fast path
// for a constant offset. Unavailable/pruned events can never authorize another send.
async function delivery(
  { api, program }: Registry,
  recipient: string,
  value: bigint,
  [id, height]: Message,
) {
  try {
    const head = await api.rpc.chain.getFinalizedHead()
    let hi = (await api.rpc.chain.getHeader(head)).number.toNumber()
    const gearHeight = async (hash: string) =>
      Number((await (await api.at(hash)).query.gear!.blockNumber!()).toString())
    let lo = height
    let candidate = hi - ((await gearHeight(head.toHex())) - height)
    while (lo <= hi && candidate >= lo && candidate <= hi) {
      const hash = (await api.rpc.chain.getBlockHash(candidate)).toHex()
      const gear = await gearHeight(hash)
      if (gear === height) {
        const view = await api.at(hash)
        const bank = ('0x6d6f646c' + view.consts.gearBank!.palletId!.toHex().slice(2)).padEnd(
          66,
          '0',
        )
        const events = await view.query.system!.events!()
        const index = creditIndex(
          Array.from(events as unknown as { event: EvidenceEvent }[], (row) => row.event),
          bank,
          program,
          recipient,
          value,
          id,
        )
        return index < 0 ? null : { block: candidate, hash, index }
      }
      if (gear < height) lo = candidate + 1
      else hi = candidate - 1
      candidate = Math.floor((lo + hi) / 2)
    }
  } catch {
    return null
  }
  return null
}
async function readTerms(reg: Registry, at: string, wallet: string, nonce: string) {
  if (!reg.deployment || reg.deployment < 12 || !moduleSchemas(reg.deployment)) return
  const row = (await query(
    reg,
    pricing(reg).OrderTerms + encode(reg, '(H256,u128)', [wallet, nonce]),
    at,
    'Option<(u32,u32,u64,u128,Vec<u64>,u32,u32,H256,u8)>',
  )) as [number, number, Amount, Amount, number[], number, number, string, number] | null
  if (!row) throw Error('MISSING_TERMS')
  const [version, validBefore, token, unit, targets, ready, end, project, priorityMask] = row
  return {
    version,
    validBefore,
    token: BigInt(token),
    unit: BigInt(unit),
    targets,
    ready,
    end,
    project,
    priorityMask,
  }
}
export async function paymentOrder(reg: Registry, at: string, wallet: string, nonce: string) {
  const row = (await query(
    reg,
    ledger(reg).Order + encode(reg, '(H256,u128)', [wallet, nonce]),
    at,
    'Option<(H256,u32,u128,Option<(H256,u32)>,u128,Vec<(u8,H256,u128,u32,Option<(H256,u32)>)>)>',
  )) as Order | null
  if (!row) return null
  const result = (await query(
    reg,
    ledger(reg).Receipt + encode(reg, '(H256,u128)', [wallet, nonce]),
    at,
    receiptV9,
  )) as [number, number, number, number[], Amount, Amount, number] | null
  if (!result) throw Error('MISSING_RECEIPT')
  return reconcilePayment(
    reg,
    wallet,
    nonce,
    row,
    result,
    await readTerms(reg, at, wallet, nonce),
    reg.deployment === 23,
  )
}
export async function reconcilePayment(
  reg: Registry,
  wallet: string,
  nonce: string,
  row: Order,
  result: [number, number, number, number[], Amount, Amount, number],
  terms: (Omit<NonNullable<Awaited<ReturnType<typeof readTerms>>>, 'priorityMask'> & { priorityMask: number | number[] }) | undefined,
  mobile: boolean,
  purchase?: { arrived: boolean; fare: bigint },
  foundation = false,
) {
  const [source, opened, attached, closed, locked, legs] = row
  const [action, state, round, ids, charged, returned, ruleVersion] = result
  const paid = BigInt(charged),
    refund = BigInt(returned)
  const travel = mobile && (action === 23 || action === 24)
  const project = legs.filter(([kind]) => kind === 1).reduce((n, p) => n + BigInt(p[2]), 0n)
  const refunds = legs.filter(([kind]) => kind === 2).reduce((n, p) => n + BigInt(p[2]), 0n)
  if (
    (closed === null) !== (state === 1) ||
    legs.some(([kind, to]) => kind !== 1 && (kind !== 2 || to !== wallet)) ||
    (closed
      ? paid + refund !== BigInt(attached) ||
        refund !== refunds ||
        paid !== project + BigInt(locked)
      : legs.length !== 0 ||
        BigInt(locked) !== paid ||
        (travel && action === 24 ? !foundation && paid === 0n : paid !== 0n) ||
        refund !== 0n)
  )
    throw Error('ORDER_UNBALANCED')
  if (terms) {
    const quantity = action === 7 ? 1 : terms.targets.length
    const deposit = terms.unit * BigInt(quantity)
    const fare =
      travel || purchase || (action === 2 && state === 1) ? BigInt(attached) - deposit : 0n
    if (
      travel &&
      (fare < 0n || (!foundation && fare === 0n) ||
        (action === 23 && (quantity !== 0 || state !== 2)) ||
        (action === 24 && (!quantity || quantity > (foundation ? 20 : 10) || (!foundation && !terms.unit))) ||
        paid !== fare + (state === 2 ? terms.unit * BigInt(ids.length) : 0n) ||
        new Set(ids).size !== ids.length ||
        ids.some((id) => !terms.targets.includes(id)) ||
        (state === 1 && ids.length !== quantity) ||
        ((state === 0 || state === 3) && ids.length !== 0))
    )
      throw Error('TRAVEL_TERMS')
    if (
      ((state !== 0 || travel || purchase) &&
        (terms.version !== ruleVersion ||
          opened >= terms.validBefore ||
          deposit + fare !== BigInt(attached) ||
          terms.ready < opened ||
          terms.end < terms.ready)) ||
      (action === 1 &&
        state === 2 &&
        (ids.some((id) => !terms.targets.includes(id)) ||
          paid !== terms.unit * BigInt(ids.length))) ||
      // Later Foundation schedules do not publish historical split rates.
      // Reconcile the actual locked amount and recipients, not a current rate.
      ((!foundation || ruleVersion === 1) &&
        project !== (action === 1 || travel ? 0n : (paid - (purchase?.fare ?? 0n)) / 2n)) ||
      legs.some(([purpose, to]) => purpose === 1 && to !== terms.project)
    )
      throw Error('ORDER_TERMS')
  }
  const payments = await Promise.all(
    legs.map(async ([purpose, recipient, amount, attempts, message], index) => {
      const value = BigInt(amount)
      const credit = message ? await delivery(reg, recipient, value, message) : null
      return {
        index,
        purpose,
        recipient,
        value,
        attempts,
        message,
        credit,
        state: !message ? 'due' : credit ? 'credited' : 'sent',
      }
    }),
  )
  return {
    terms,
    business: { action, state, round, ids, paid, refund, ruleVersion },
    program: reg.program,
    wallet,
    nonce,
    source,
    opened,
    attached: BigInt(attached),
    closed,
    locked: BigInt(locked),
    payments,
  }
}
