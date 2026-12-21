import { test } from 'node:test'
import assert from 'node:assert/strict'
import { TypeRegistry } from '@polkadot/types'
import { u8aToHex } from '@polkadot/util'
import { paymentOrder } from '../sdk/assets.js'
import { genesisHeaders as h, mobilityHeaders, explorationHeaders } from '../sdk/genesisHeaders.js'
import { query, type Registry } from '../sdk/registry.js'

const payer = '0x' + '01'.repeat(32)
const source = '0x' + '02'.repeat(32)
const project = '0x' + '03'.repeat(32)
const fare = 100000000
const fee = 10000000000
const orderType =
  'Option<(H256,u32,u128,Option<(H256,u32)>,u128,Vec<(u8,H256,u128,u32,Option<(H256,u32)>)>)>'
const termsType = 'Option<(u32,u32,u64,u128,Vec<u64>,u32,u32,H256,u8)>'
const receiptType = 'Option<(u8,u8,u32,Vec<u64>,u128,u128,u32)>'

function replies(rows: Record<string, [string, unknown]>, route = 1) {
  const api = new TypeRegistry()
  return {
    api,
    program: source,
    owner: payer,
    deployment: 23,
    ws: {
      async send(method: string, params: unknown[]) {
        assert.equal(method, 'gear_calculateReplyForHandle')
        assert.equal(params.at(-1), 'finalized')
        const header = String(params[2]).slice(0, 34)
        const [type, row] = rows[header]!
        const bytes = api.createType(type, row).toU8a()
        return {
          code: { Success: 'Manual' },
          payload:
            header.slice(0, 30) +
            route.toString(16).padStart(2, '0') +
            '00' +
            u8aToHex(bytes).slice(2),
        }
      },
    },
  } as unknown as Registry
}

test('v23 mobility and exploration replies cannot be interchanged or read as wilderness', async () => {
  for (const [header, route] of [
    [mobilityHeaders.Position, 7],
    [explorationHeaders.Exploration, 8],
  ] as const) {
    const reg = replies({ [header]: ['Option<u64>', null] }, route)
    assert.equal(await query(reg, header, 'finalized', 'Option<u64>', 0, route), null)
    await assert.rejects(query(reg, header, 'finalized', 'Option<u64>'), /Invalid contract reply/)
    await assert.rejects(
      query(reg, header, 'finalized', 'Option<u64>', 0, route === 7 ? 8 : 7),
      /Invalid contract reply/,
    )
  }
})

test('pending combined order locks fare only and rejects a second charge', async () => {
  const read = (paid: number, ids: number[]) =>
    paymentOrder(
      replies({
        [h.Order]: [orderType, [source, 12, fare + 2 * fee, null, paid, []]],
        [h.Receipt]: [receiptType, [24, 1, 1, ids, paid, 0, 1]],
        [h.OrderTerms]: [termsType, [1, 50, 7, fee, [14, 11], 20, 28, project, 0]],
      }),
      'finalized',
      payer,
      '3',
    )
  assert.equal((await read(fare, [14, 11]))?.locked, BigInt(fare))
  for (const ids of [[14], [11, 11], [11, 12]])
    await assert.rejects(read(fare, ids), /TRAVEL_TERMS/)
  await assert.rejects(read(fare + fee, [14, 11]), /TRAVEL_TERMS/)
  await assert.rejects(read(0, [14, 11]), /ORDER_UNBALANCED/)
})

test('failed, lost, won and expired exploration legs preserve the paid journey', async () => {
  for (const [state, ids] of [
    [0, []],
    [2, []],
    [2, [14]],
    [2, [11, 14]],
    [3, []],
  ] as const) {
    const paid = fare + ids.length * fee
    const due = (2 - ids.length) * fee
    const record = await paymentOrder(
      replies({
        [h.Order]: [
          orderType,
          [source, 12, fare + 2 * fee, [source, 20], paid, due ? [[2, payer, due, 0, null]] : []],
        ],
        [h.Receipt]: [receiptType, [24, state, 1, ids, paid, due, 1]],
        [h.OrderTerms]: [termsType, [1, 50, 7, fee, [14, 11], 20, 28, project, 0]],
      }),
      'finalized',
      payer,
      '3',
    )
    assert.equal(record?.locked, BigInt(paid))
    assert.equal(record?.business.refund, BigInt(due))
    assert.deepEqual(
      record?.payments.map((p) => p.state),
      due ? ['due'] : [],
    )
  }
})
