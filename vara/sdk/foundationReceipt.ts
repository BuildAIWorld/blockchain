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
type Terms = [number, number, Id, Id, Id[], number, number, string, number]
export async function gameReceipt(s: Snapshot, role: 3 | 4 | 5, nonce: bigint, payer = s.owner) {
  if (!/^0x[0-9a-f]{64}$/.test(payer) || nonce <= 0n || nonce >= 2n ** 128n)
    throw Error('WORLD_ORDER_KEY')
  const key = s.encode('(H256,u128)', [payer, nonce])
  const receipt = (await s.read(
    role,
    'Settlement.Receipt',
    'Option<(u8,u8,u32,Vec<u64>,u128,u128,u32)>',
    key,
  )) as Receipt | null
  const outstanding =
    role === 3
      ? ((await s.read(3, 'Birth.Pending', 'Option<(u128,u8,u64)>', payer.slice(2))) as
          [Id, number, Id] | null)
      : await s.read(
          role,
          'Recovery.Outstanding',
          'Option<(H256,(u8,u64,u64,u32,u32,u128),H256)>',
          key,
        )
  const pending =
    role === 3
      ? outstanding && BigInt((outstanding as [Id, number, Id])[0]) === nonce
        ? outstanding
        : null
      : outstanding
  const [order, terms] = await Promise.all([
    s.read(
      role,
      'Settlement.Order',
      'Option<(H256,u32,u128,Option<(H256,u32)>,u128,Vec<(u8,H256,u128,u32,Option<(H256,u32)>)>)>',
      key,
    ) as Promise<Order | null>,
    s.read(
      role,
      'Settlement.OrderTerms',
      'Option<(u32,u32,u64,u128,Vec<u64>,u32,u32,H256,u8)>',
      key,
    ) as Promise<Terms | null>,
  ])
  if (!order !== !terms) throw Error('WORLD_ORDER')
  if (order?.[3]) {
    const total = order[5].reduce((sum, p) => sum + BigInt(p[2]), BigInt(order[4]))
    if (total !== BigInt(order[2])) throw Error('WORLD_ORDER_AMOUNT')
  }
  const payments =
    order?.[5].map(([kind, to, value, attempts, sent], index) => ({
      index,
      kind,
      to,
      value: BigInt(value),
      attempts,
      sent,
    })) ?? []
  return { at: s.at, world: s.world, role, payer, nonce, receipt, pending, order, terms, payments }
}

// Old pages permit lookup by payer + nonce. Never choose the first ledger on collision.
export async function orderAt(
  connection: Connection,
  s: Snapshot,
  payer: string,
  nonce: string,
  ledger?: 3 | 4 | 5,
) {
  if (!/^[1-9][0-9]{0,38}$/.test(nonce) || BigInt(nonce) >= 2n ** 128n) throw Error('NONCE')
  const roles = ledger ? [ledger] : ([3, 4, 5] as const)
  const records = await Promise.all(roles.map((role) => gameReceipt(s, role, BigInt(nonce), payer)))
  const found = records.filter((x) => x.order)
  if (found.length > 1) throw Error('AMBIGUOUS_LEDGER')
  const row = found[0]
  if (!row?.order || !row.terms) return null
  if (!row.receipt) throw Error('MISSING_RECEIPT')
  const [version, validBefore, token, unit, targets, ready, end, project, priorityMask] = row.terms
  const [action, state, round, ids, charged, returned, rules] = row.receipt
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
    true,
  )
}
