// Fault injection only on a disposable local database, using unmodified programs.
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { u8aToHex } from '@polkadot/util'
import { gameReceipt, openFoundation, residentAt } from '../dist/index.js'
import { orderAt } from '../dist/foundationReceipt.js'
import { unit } from '../dist/registry.js'
import { buildPrograms } from './foundation-build.mjs'
import { deploy } from './foundation-deploy.mjs'
import { withRestart } from './project-node.mjs'
import { meter, record } from './measure.mjs'

const programs = new Map([...buildPrograms()].filter(([role]) => role <= 6))
const scope = [0, 1]
const first = async (api) => (await api.rpc.chain.getBlockHash(1)).toHex()
const height = async (api) => Number((await api.query.gear.blockNumber()).toString())
const connect = ({ api, ws, alice }, pin) =>
  openFoundation({ api, ws, owner: u8aToHex(alice.publicKey) }, pin)
const purchase = '(u128,u64,Vec<u64>,(u64,u32),u32,Vec<u8>,(u32,u32),((u64,u64),(u16,Vec<u8>),u128))'
const key = (s, n) => s.encode('(H256,u128)', [s.owner, n])
async function holdings(s, c) {
  const [total, stock, pocket, supply] = await Promise.all([
    s.read(5, 'Estate.Totals', '(u64,u64,u64,[u64;2])'),
    s.read(5, 'Estate.Page', 'Vec<Option<(u64,u64,u32,u32,bool)>>', s.encode('Vec<u64>', [c])),
    s.read(5, 'Estate.Inventory', '(u64,u64,u64)', s.encode('u64', 1)),
    s.read(5, 'Estate.Supply', 'Vec<(u8,u64,u64,u64,u64,u64,u64,u64)>'),
  ])
  assert.equal(supply.length, 2)
  for (const [, cap, ...buckets] of supply)
    assert.equal(
      buckets.reduce((sum, n) => sum + BigInt(n), 0n),
      BigInt(cap),
    )
  return { total, plot: stock[0], pocket, supply }
}
async function before(ctx) {
  const { api } = ctx
  const { address, salt, encode, call, batch, read, page, costs, alice } = await deploy(
    ctx,
    programs,
  )
  const pin = { registry: address(0), world: u8aToHex(salt) }
  const client = await connect(ctx, pin)
  const c = (
    await read(4, 'GeographyView.Territory', '(u32,u64,u32,u64,u64,Vec<u64>)', '', 5)
  )[5][0]
  const end = (await height(api)) + 100
  const birth = (n) =>
    call(
      3,
      'Birth.Apply',
      encode('(u128,u64,Text,u32,u8,u32,u32,(u32,u32),Option<(u32,H256)>)', [
        n,
        c,
        'Visitor',
        24,
        0,
        1,
        end,
        scope,
        null,
      ]),
      unit,
      55000000000,
    )
  await batch('concurrent-birth', birth(1), birth(2))
  const s = await client.snapshot()
  const born = await gameReceipt(s, 3, 1n)
  assert.equal(born.receipt?.[1], 2)
  assert.equal((await gameReceipt(s, 3, 2n)).order, null)
  assert.equal(await s.read(3, 'Residents.Census', 'u64'), 1)
  const person = await residentAt(s, 1)
  assert.equal(person.position[0], c)
  const stock = await holdings(s, c)
  assert.equal(stock.plot[2], page.find((p) => p[0] === c)[6][0])
  // Stop after the request was persisted but before the continuation could settle.
  const until = (await height(api)) + 12
  const args = encode(purchase, [3, 1, [c], [1, 1], until, [0], scope, [[c, 0], [0, []], 0]])
  await costs.execute(
    call(5, 'Operations.Buy', args, unit, 14500000000),
    alice,
    'interrupted-buy',
    { value: unit },
  )
  const latest = await client.snapshot()
  const interrupted = await gameReceipt(latest, 5, 3n)
  record({ kind: 'checkpoint', pin, interrupted, stock })
  assert.equal((await residentAt(latest, 1)).controller[3], 2)
  assert(interrupted.pending && !interrupted.receipt && !interrupted.order)
  return {
    firstBlock: await first(api),
    pin,
    c,
    until,
    person,
    born,
    stock,
    interrupted,
  }
}
async function after(ctx, { firstBlock, pin, c, until, person, born, stock, interrupted }) {
  const { api, alice } = ctx
  assert.equal(await first(api), firstBlock)
  const client = await connect(ctx, pin)
  const { encode } = client
  const costs = await meter(ctx, 'restarted')
  const call = (role, method, args, value = 0n, gas = 25000000000) => {
    const { program, payload } = client.target(role, method, args)
    return api.tx.gear.sendMessage(program, payload, gas, value, true)
  }
  const batch = (label, ...calls) => costs.execute(api.tx.utility.batchAll(calls), alice, label)
  const start = await client.snapshot()
  const resumed = await residentAt(start, 1)
  assert.deepEqual(resumed, {
    ...person,
    at: start.at,
    controller: [...person.controller.slice(0, 3), 2],
  })
  assert.deepEqual((await gameReceipt(start, 5, 3n)).pending, interrupted.pending)
  assert.deepEqual(await holdings(start, c), stock)
  for (let i = 0; i < 60 && (await height(api)) < until; i++) await delay(1000)
  assert((await height(api)) >= until)
  const close = () => call(5, 'Recovery.Close', key(start, 3))
  await batch(
    'recover-and-repeat',
    close(),
    close(),
    call(3, 'Birth.Recover', key(start, 1)),
    call(3, 'Settlement.RetryPayment', encode('(H256,u128,u8)', [start.owner, 1, 0])),
  )
  const recovered = await client.snapshot()
  const refund = await gameReceipt(recovered, 5, 3n)
  assert.equal(refund.pending, null)
  assert.equal(refund.receipt[1], 0)
  assert.equal(BigInt(refund.receipt[5]), unit)
  assert.equal(refund.payments.length, 1)
  const [payment] = refund.payments
  assert(
    payment.sent && payment.attempts === 1 && payment.value === unit && payment.to === start.owner,
  )
  assert.deepEqual(await residentAt(recovered, 1), {
    ...person,
    at: recovered.at,
  })
  const paid = await orderAt({ ...ctx, owner: start.owner }, recovered, start.owner, '3')
  assert.equal(paid.payments[0].state, 'credited')
  assert.deepEqual(await holdings(recovered, c), stock)
  assert.deepEqual((await gameReceipt(recovered, 3, 1n)).order, born.order)
  const end = (await height(api)) + 100
  const buy = (n) =>
    call(
      5,
      'Operations.Buy',
      encode(purchase, [n, 1, [c], [1, 1], end, [0], scope, [[c, 0], [0, []], 0]]),
      unit,
      85000000000,
    )
  await batch('race-buy', buy(4), buy(5))
  const titled = await client.snapshot()
  const purchases = await Promise.all([4n, 5n].map((n) => gameReceipt(titled, 5, n)))
  assert.deepEqual(purchases.map((x) => x.receipt[1]).sort(), [0, 2])
  assert.equal(
    purchases.reduce((sum, x) => sum + BigInt(x.receipt[5]), 0n),
    unit,
  )
  assert.equal((await holdings(titled, c)).plot[0], 1)
  const harvest = (n) =>
    call(
      5,
      'Operations.Harvest',
      encode('(u128,u64,u64,u8,u32,u32,u64,(u64,u32),u32,(u32,u32))', [
        n,
        1,
        c,
        0,
        stock.plot[2],
        1,
        1,
        [1, 1],
        end,
        scope,
      ]),
      0n,
      45000000000,
    )
  await batch('race-harvest', harvest(6), harvest(6), harvest(7))
  const mined = await client.snapshot()
  const states = await Promise.all(
    [6n, 7n].map(async (n) => (await gameReceipt(mined, 5, n)).receipt[1]),
  )
  assert.deepEqual(states.sort(), [0, 2])
  const expected = await holdings(mined, c)
  assert.equal(expected.plot[2], stock.plot[2] - 1)
  assert.deepEqual(expected.pocket, [1, 1, 0])
  const deliver = () => call(4, 'Distribution.Deliver', encode('Vec<u64>', [c]), 0n, 30000000000)
  await batch(
    'replay-stock-and-refund',
    deliver(),
    deliver(),
    close(),
    call(5, 'Settlement.RetryPayment', encode('(H256,u128,u8)', [start.owner, 3, 0])),
  )
  const final = await client.snapshot()
  assert.deepEqual(await holdings(final, c), expected)
  assert.deepEqual((await gameReceipt(final, 5, 3n)).order, refund.order)
  assert.deepEqual(await residentAt(final, 1), {
    ...person,
    at: final.at,
    inventory: expected.pocket,
  })
  const connection = { api, ws: ctx.ws, owner: start.owner }
  const [to, fare] = await final.read(
    4,
    'WorldMobility.QuoteRoute',
    'Option<(u64,u128)>',
    encode('(u64,(u16,Vec<u8>))', [c + 1, [1, [0]]]),
  )
  assert.equal(to, c)
  const value = BigInt(fare) + unit / 100n
  // A stale origin revision must refund both legs and leave position unchanged.
  const params = encode(
    '(u128,u64,(u64,u64),(u16,Vec<u8>),(u32,Vec<u64>),(u64,u32,u16,u8,u32),(u32,u32))',
    [8, 1, [c + 1, 1], [1, [0]], [1, [c + 2]], [1, 1, 1, 1, end], scope],
  )
  await costs.execute(
    call(4, 'WorldExploration.MoveAndRegister', params, value, 55000000000),
    alice,
    'stale-combined',
    { value },
  )
  const rejected = await client.snapshot()
  const trip = await orderAt(connection, rejected, start.owner, '8')
  assert.equal(trip.business.paid, 0n)
  assert.equal(trip.business.refund, value)
  assert.equal(trip.payments[0].state, 'credited')
  assert.deepEqual(await residentAt(rejected, 1), {
    ...person,
    at: rejected.at,
    inventory: expected.pocket,
  })
  record({
    kind: 'restarted',
    firstBlock,
    pin,
    at: rejected.at,
    refund,
    credit: paid.payments[0].credit,
    trip,
    expected,
    states,
  })
}
await withRestart(before, after)
