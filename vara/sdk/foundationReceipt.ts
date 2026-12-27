import { validPriority } from './foundationLimits.js'
import { hexToU8a } from '@polkadot/util'
import { reconcilePayment } from './assets.js'
import type { Connection, Snapshot } from './foundation.js'
type Id = number | string
type Receipt = [number, number, number, Id[], Id, Id, number]
type Order = [
  string,
  number,
  Id,
  [string, number] | null,
  Id,
  [number, string, Id, number, [string, number] | null][],
]
type Terms<T = number[]> = [number, number, Id, Id, Id[], number, number, string, T]
function orderKey(s: Snapshot, payer: string, nonce: bigint) {
  if (!/^0x[0-9a-f]{64}$/.test(payer) || nonce <= 0n || nonce >= 2n ** 128n)
    throw Error('WORLD_ORDER_KEY')
  return s.encode('(H256,u128)', [payer, nonce])
}
async function ledgerOrder(s: Snapshot, role: 3 | 4 | 5, key: string) {
  const [order, raw] = await Promise.all([
    s.read(
      role,
      'Settlement.Order',
      'Option<(H256,u32,u128,Option<(H256,u32)>,u128,Vec<(u8,H256,u128,u32,Option<(H256,u32)>)>)>',
      key,
    ) as Promise<Order | null>,
    s.read(
      role,
      'Settlement.OrderTerms',
      'Option<(u32,u32,u64,u128,Vec<u64>,u32,u32,H256,Vec<u8>)>',
      key,
    ) as Promise<Terms<string | number[]> | null>,
  ])
  let terms: Terms | null = null
  if (raw) {
    const bytes = typeof raw[8] === 'string' ? Array.from(hexToU8a(raw[8])) : raw[8]
    if (!validPriority(bytes, role === 5 && raw[4].length ? raw[4].length : 8))
      throw Error('WORLD_ORDER_PRIORITY')
    const [version, until, token, unit, targets, ready, end, project] = raw
    terms = [version, until, token, unit, targets, ready, end, project, bytes]
  }
  if (!order !== !terms) throw Error('WORLD_ORDER')
  if (order?.[3]) {
    const total = order[5].reduce((sum, p) => sum + BigInt(p[2]), BigInt(order[4]))
    if (total !== BigInt(order[2])) throw Error('WORLD_ORDER_AMOUNT')
  }
  return { role, order, terms }
}
async function business(s: Snapshot, role: 3 | 4 | 5, key: string) {
  const receipt = (await s.read(
    role,
    'Settlement.Receipt',
    'Option<(u8,u8,u32,Vec<u64>,u128,u128,u32)>',
    key,
  )) as Receipt | null
  return receipt
}
async function purchaseResult(
  s: Snapshot,
  key: string,
  terms: Terms | null,
  receipt: Receipt | null,
  order: Order | null,
) {
  if (receipt?.[0] !== 2 || !terms?.[4].length || !order || receipt[1] === 1) return
  const result = (await s.read(
    5,
    'Operations.PurchaseResult',
    'Option<((bool,u64,u64,u32),Vec<u8>)>',
    key,
  )) as [[boolean, number, number, number], string | number[]] | null
  if (!result) throw Error('MISSING_PURCHASE')
  const [[arrived, end, revision, block], raw] = result
  const reasons = typeof raw === 'string' ? Array.from(hexToU8a(raw)) : raw
  const unit = BigInt(terms[3])
  const fare = arrived ? BigInt(order[2]) - unit * BigInt(terms[4].length) : 0n
  const cells = terms[4].map((target, i) => ({
    id: Number(target),
    reason: reasons[i]!,
  }))
  const won = cells.filter((c) => c.reason === 0).map((c) => c.id)
  if (
    reasons.length !== cells.length ||
    reasons.some((r) => r > 7 || (!arrived && r !== 1)) ||
    won.length !== receipt[3].length ||
    won.some((id, i) => id !== Number(receipt[3][i])) ||
    (arrived && !terms[4].includes(end)) ||
    fare < 0n ||
    BigInt(receipt[4]) !== fare + unit * BigInt(won.length) ||
    BigInt(receipt[5]) + BigInt(receipt[4]) !== BigInt(order[2])
  )
    throw Error('PURCHASE_TERMS')
  return { arrived, end, revision, block, fare, cells, unit }
}
export async function gameReceipt(s: Snapshot, role: 3 | 4 | 5, nonce: bigint, payer = s.owner) {
  const key = orderKey(s, payer, nonce)
  const [{ order, terms }, receipt, outstanding] = await Promise.all([
    ledgerOrder(s, role, key),
    business(s, role, key),
    role === 3
      ? s.read(3, 'Birth.Pending', 'Option<(u128,u8,u64)>', payer.slice(2))
      : s.read(role, 'Recovery.Outstanding', 'Option<(H256,(u8,u64,u64,u32,u32,u128),H256)>', key),
  ])
  const pending =
    role === 3
      ? outstanding && BigInt((outstanding as [Id, number, Id])[0]) === nonce
        ? outstanding
        : null
      : outstanding
  const payments =
    order?.[5].map(([kind, to, value, attempts, sent], index) => ({
      index,
      kind,
      to,
      value: BigInt(value),
      attempts,
      sent,
    })) ?? []
  const purchase = role === 5 ? await purchaseResult(s, key, terms, receipt, order) : undefined
  return {
    at: s.at,
    world: s.world,
    role,
    payer,
    nonce,
    receipt,
    pending,
    order,
    terms,
    payments,
    purchase,
  }
}

// A payer and nonce can appear in multiple ledgers. Never choose the first ledger on collision.
export async function orderAt(
  connection: Connection,
  s: Snapshot,
  payer: string,
  nonce: string,
  ledger?: 3 | 4 | 5,
) {
  if (!/^[1-9][0-9]{0,38}$/.test(nonce) || BigInt(nonce) >= 2n ** 128n) throw Error('NONCE')
  const key = orderKey(s, payer, BigInt(nonce))
  const roles = ledger ? [ledger] : ([3, 4, 5] as const)
  const records = await Promise.all(roles.map((role) => ledgerOrder(s, role, key)))
  const found = records.filter((x) => x.order)
  if (found.length > 1) throw Error('AMBIGUOUS_LEDGER')
  const row = found[0]
  if (!row?.order || !row.terms) return null
  const receipt = await business(s, row.role, key)
  if (!receipt) throw Error('MISSING_RECEIPT')
  const [version, validBefore, token, unit, targets, ready, end, project, priorityMask] = row.terms
  const [action, state, round, ids, charged, returned, rules] = receipt
  // A rejected authorization never opens a trip. Only this exact full refund
  // can omit the journey terms. A failed survey after arrival still owes the fare.
  const refused =
    (action === 23 || action === 24) && state === 0 && BigInt(charged) === 0n && !ready
  if (
    refused &&
    (row.role !== 4 ||
      !row.order[3] ||
      BigInt(row.order[2]) === 0n ||
      BigInt(returned) !== BigInt(row.order[2]) ||
      round !== 0 ||
      ids.length ||
      version !== rules ||
      validBefore <= row.order[1] ||
      !BigInt(token) ||
      BigInt(unit) !== 0n ||
      targets.length ||
      ready ||
      end ||
      priorityMask[0])
  )
    throw Error('TRAVEL_TERMS')
  return reconcilePayment(
    { ...connection, program: s.peers[row.role]! },
    payer,
    nonce,
    row.order,
    [action, state, round, ids.map(Number), charged, returned, rules],
    {
      version,
      validBefore,
      token: BigInt(token),
      unit: BigInt(unit),
      targets: targets.map(Number),
      ready,
      end,
      project,
      priorityMask,
    },
    !refused,
    row.role === 5 ? await purchaseResult(s, key, row.terms, receipt, row.order) : undefined,
    true,
  )
}
