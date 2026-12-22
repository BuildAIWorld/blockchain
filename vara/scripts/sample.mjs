// Replay explicit inputs against a freshly activated, isolated social world.
import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
import { genesisHeaders as h } from '../dist/genesisHeaders.js'
import { birthHeaders as bh } from '../dist/birthHeaders.js'
import { messageHeaders as chat } from '../dist/messageHeaders.js'
import { title, paymentOrder } from '../dist/assets.js'
import { query, unit } from '../dist/registry.js'
import { record } from './measure.mjs'

export async function sample({
  commuteCosts,
  centers,
  ctx,
  reg,
  costs,
  travel,
  call,
  birth,
  birthType,
  encode,
  scope,
  expiry,
  version,
  message,
  c,
  plots,
  receipt,
  status,
  head,
}) {
  const { alice, ws } = ctx
  const { owner, program } = reg
  if (commuteCosts) {
    const { commuteCenter } = await import('./commute.mjs')
    c = await commuteCenter(centers, travel.quote)
  }
  const start = c + 1
  const plot = async () => (await plots()).find((p) => p[0] === c)
  const run = async (action, id, payload, value = 0n, cap = 48000000000) => {
    const gas = await ws.send('gear_calculateGasForHandle', [
      owner,
      id,
      payload,
      Number(value),
      true,
    ])
    assert(gas.min_limit <= cap)
    await costs.execute(call(id, payload, value, cap), alice, action, { id, payload, value, gas })
  }
  await run(
    'birth',
    birth,
    bh.Born + encode(birthType, [1, start, 'Visitor', 24, 0, version, await expiry()]) + scope,
    unit,
    65000000000,
  )
  assert.equal((await receipt(alice, 1))[1], 2)
  assert.deepEqual((await travel.position(1)).slice(0, 2), [start, 0])
  if (commuteCosts) {
    const { commute } = await import('./commute.mjs')
    return commute(ctx, { costs, program, owner, encode, c, foundation: false })
  }
  const move = await travel.build(2, 1, 0, [start, c])
  await run('move', program, move.payload, move.value)
  assert.deepEqual((await travel.position(1)).slice(0, 2), [c, 1])
  assert.equal((await paymentOrder(reg, await head(), owner, '2')).locked, move.fare)
  await run(
    'say',
    message,
    chat.Say + encode('(u64,u64,u64,u64,u64,u32,Text)', [1, 1, c, 1, 0, await expiry(), 'Hello']),
  )
  const lines = await query(
    { ...reg, program: message },
    chat.Messages + encode('(u64,u64)', [c, 0]),
    await head(),
    'Vec<(u64,u64,u64,u64,u64,u32,u64,Text)>',
  )
  assert.equal(lines[0][7], 'Hello')
  assert.deepEqual(lines[0].slice(0, 5), [1, c, 1, 1, 1])
  const stamp = encode('(u64,u32)', [1, version])
  const order =
    encode('(u128,u64,Vec<u64>)', [3, 1, [c]]) + stamp + encode('(u32,u8)', [await expiry(), 0])
  await run('buy', program, h.Buy + order + scope, unit)
  assert.equal((await plot())[2][0], owner)
  const revision = async () => encode('u64', (await title(reg, await head(), c)).revision)
  for (const [kind, qty] of [
    [0, 2],
    [1, 1],
  ]) {
    const stock = (await plot())[5 + kind]
    const data = encode('(u128,u64,u64,u8,u32,u32)', [4 + kind, 1, c, kind, stock, qty])
    await run('harvest', program, h.Harvest + data + (await revision()) + stamp + scope)
    assert.equal((await plot())[5 + kind], stock - qty)
  }
  await run(
    'prepare',
    program,
    h.PrepareLand + encode('(u128,u64,u64)', [6, 1, c]) + (await revision()) + stamp + scope,
  )
  assert.equal((await plot())[9], true)
  const round = (await status())[1]
  const combined = await travel.build(7, 1, 1, [c, start], [c + 2], round)
  const first = (await ctx.api.rpc.chain.getHeader(await head())).number.toNumber()
  await run('moveAndRegister', program, combined.payload, combined.value)
  assert.deepEqual((await travel.position(1)).slice(0, 2), [start, 2])
  const registration = await travel.exploration(alice, 7)
  assert.deepEqual(registration.slice(2, 6), [start, 2, 2, round])
  assert.equal(registration[6], 1)
  for (let i = 0; i < 45 && (await status())[1] === round; i++) await wait(2000)
  const settled = await travel.exploration(alice, 7)
  assert.equal(settled[6], 2)
  assert.equal(settled[9][0][0], c + 2)
  assert.equal(settled[9][0][1], 2)
  assert.equal((await plots()).length, 109)
  const orderAfter = await paymentOrder(reg, await head(), owner, '7')
  assert.equal(orderAfter.locked, combined.fare + unit / 100n)
  assert.equal(orderAfter.business.paid, combined.value)
  assert.equal(orderAfter.business.refund, 0n)
  const at = await head()
  const last = (await ctx.api.rpc.chain.getHeader(at)).number.toNumber()
  const blocks = []
  for (let number = first + 1; number <= last; number++) {
    const hash = (await ctx.api.rpc.chain.getBlockHash(number)).toHex()
    const state = await ctx.api.at(hash)
    const events = (await state.query.system.events()).map((x) => x.event)
    if (events.some((e) => e.method === 'TransactionFeePaid')) continue
    const rows = events.filter((e) => ['gear', 'balances'].includes(e.section))
    if (rows.length)
      blocks.push({ number, hash, events: rows.map((e) => [e.method, e.data.toJSON()]) })
  }
  record({ kind: 'checked', c, lines, registration, settled, at, blocks })
}
