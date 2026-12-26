import { account } from './councilFinance.js'
import { check } from './councilManagement.js'
import type { Intent } from './councilTypes.js'
import type { Foundation, Snapshot } from './foundation.js'
import { signatures } from './councilExplorerAbi.js'
import { amount } from './registry.js'
import { worldId } from './worldGrid.js'

const actions = ['recoverBirth', 'resumePurchase', 'closeAction', 'retryPayment', 'deliverStock']
export function recovery(intent: Intent) {
  return actions.includes(intent.action)
}

function orderKey(s: Snapshot, intent: Intent) {
  const { nonce } = intent
  check(nonce && /^[1-9]\d{0,38}$/.test(nonce) && BigInt(nonce) < 2n ** 128n, 'NONCE')
  return s.encode('(H256,u128)', [account(intent.payer ?? ''), BigInt(nonce)])
}

async function payment(s: Snapshot, intent: Intent) {
  const { ledger, index } = intent
  check(ledger === 3 || ledger === 4 || ledger === 5, 'LEDGER')
  check(index !== undefined && Number.isInteger(index) && index >= 0 && index < 256, 'INDEX')
  const key = orderKey(s, intent)
  const order = (await s.read(
    ledger,
    'Settlement.Order',
    signatures['Settlement.Order'][1],
    key,
  )) as
    | [
        string,
        number,
        string,
        unknown,
        string,
        [number, string, string, number, [string, number] | null][],
      ]
    | null
  const row = order?.[5][index]
  check(row, 'PAYMENT')
  const [purpose, recipient, value, attempts, message] = row
  return {
    ledger,
    key,
    index,
    purpose,
    recipient,
    amount: amount(BigInt(value)),
    attempts,
    message,
  } as const
}

async function outstanding(s: Snapshot, intent: Intent) {
  const { ledger } = intent
  check(ledger === 4 || ledger === 5, 'LEDGER')
  const key = orderKey(s, intent)
  return s.read(
    ledger,
    'Recovery.Outstanding',
    signatures['Recovery.Outstanding'][1],
    key,
  ) as Promise<[string, [number, number, number, number, number, string], string] | null>
}

function birth(s: Snapshot, intent: Intent) {
  return s.read(
    3,
    'Birth.Pending',
    signatures['Birth.Pending'][1],
    account(intent.payer ?? '').slice(2),
  ) as Promise<[string, number, number] | null>
}

function delivery(s: Snapshot, plot: string) {
  return s.read(5, 'Delivery.Receipt', signatures['Delivery.Receipt'][1], plot) as Promise<
    [string, string | null] | null
  >
}

export async function recoveryTerms(client: Foundation, s: Snapshot, gear: number, intent: Intent) {
  const { action, ledger } = intent
  if (action === 'deliverStock') {
    check(intent.point, 'POINT')
    const plot = worldId(intent.point.x, intent.point.z)
    const key = s.encode('u64', plot)
    const rows = (await s.read(
      4,
      'GeographyView.Page',
      signatures['GeographyView.Page'][1],
      key,
    )) as [number][]
    check(rows[0]?.[0] === plot && !(await delivery(s, key)), 'STOCK')
    return {
      call: client.target(4, 'Distribution.Deliver', s.encode('Vec<u64>', [plot])),
      evidence: { plot },
    }
  }
  const key = orderKey(s, intent)
  if (action === 'recoverBirth') {
    const pending = await birth(s, intent)
    check(pending && BigInt(pending[0]) === BigInt(intent.nonce!), 'BIRTH')
    return {
      call: client.target(3, 'Birth.Recover', key),
      evidence: { pending },
      gas: 120000000000,
    }
  }
  if (action === 'resumePurchase') {
    const receipt = (await s.read(
      5,
      'Settlement.Receipt',
      signatures['Settlement.Receipt'][1],
      key,
    )) as number[] | null
    check(receipt?.[0] === 2 && receipt[1] === 1, 'PURCHASE')
    check(
      !(await s.read(
        5,
        'Operations.PurchaseResult',
        signatures['Operations.PurchaseResult'][1],
        key,
      )),
      'SETTLED',
    )
    return {
      call: client.target(5, 'Operations.ResumePurchase', key),
      evidence: { receipt },
      gas: 120000000000,
    }
  }
  if (action === 'closeAction') {
    check(ledger === 4 || ledger === 5, 'LEDGER')
    const ticket = await outstanding(s, intent)
    check(ticket && gear >= ticket[1][4], 'NOT_EXPIRED')
    return {
      call: client.target(ledger, 'Recovery.Close', key),
      evidence: { ticket },
      effectiveAfter: ticket[1][4],
    }
  }
  check(action === 'retryPayment')
  const row = await payment(s, intent)
  check(!row.message, 'ALREADY_SENT')
  return {
    call: client.target(row.ledger, 'Settlement.RetryPayment', key + s.encode('u8', row.index)),
    evidence: row,
  }
}

export async function recoveryEffect(s: Snapshot, intent: Intent) {
  switch (intent.action) {
    case 'retryPayment':
      return !!(await payment(s, intent)).message
    case 'deliverStock': {
      const plot = worldId(intent.point!.x, intent.point!.z)
      const receipt = await delivery(s, s.encode('u64', plot))
      return !!receipt && !receipt[1]
    }
    case 'resumePurchase':
      return !!(await s.read(
        5,
        'Operations.PurchaseResult',
        signatures['Operations.PurchaseResult'][1],
        orderKey(s, intent),
      ))
    case 'recoverBirth': {
      const pending = await birth(s, intent)
      return !pending || BigInt(pending[0]) !== BigInt(intent.nonce!)
    }
    case 'closeAction':
      return !(await outstanding(s, intent))
  }
}
