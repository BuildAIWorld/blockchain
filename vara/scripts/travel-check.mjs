// Isolated v23 chain fixtures. All paths are explicit; never plan inside the SDK.
import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
import { encodeRoute, replayRoute } from '@myaiworld/protocol'
import { hexToU8a, u8aToHex } from '@polkadot/util'
import {
  mobilityHeaders as m,
  explorationHeaders as e,
  genesisHeaders as h,
} from '../dist/genesisHeaders.js'
import { query, unit } from '../dist/registry.js'
import { money, paymentOrder } from '../dist/assets.js'
import { submit } from './chain.mjs'

const fee = unit / 100n
const address = (wallet) => u8aToHex(wallet.publicKey)
const positionType = 'Option<(u64,u64,u32,Option<(H256,u128)>)>'
const journeyType =
  'Option<((H256,u128),H256,u32,(u64,u64),u64,(u16,Vec<u8>),(u64,u32,u16,u8,u32),u128,u32)>'
const recordType = 'Option<(u64,u64,u64,u64,Option<u64>,u32,u8,u128,u128,Vec<(u64,u8,u128)>)>'

export function travelCalls({ reg, head, encode, scope, expiry }) {
  const view = async (payload, type, route = 7, at) =>
    query(reg, payload, at ?? (await head()), type, 0, route)
  const position = (token, at) => view(m.Position + encode('u64', token), positionType, 7, at)
  const journey = (token, seq) => view(m.Journey + encode('(u64,u64)', [token, seq]), journeyType)
  const exploration = (pair, nonce) =>
    view(e.Exploration + encode('(H256,u128)', [address(pair), nonce]), recordType, 8)
  const totals = () => view(m.TravelTotals, '(u128,u128)')
  const quote = (start, path) =>
    view(m.QuoteRoute + encode('(u64,(u16,Vec<u8>))', [start, path]), 'Option<(u64,u128)>')
  const build = async (nonce, token, revision, path, targets = [], round = 1, epoch = 1) => {
    const { start, steps, packed } = encodeRoute(path)
    const route = [steps, Array.from(packed)] // Uint8Array is interpreted as pre-encoded SCALE.
    const price = steps ? await quote(start, route) : [start, 0]
    assert.equal(price?.[0], path.at(-1))
    const payload =
      (steps ? (targets.length ? e.MoveAndRegister : m.Move) : e.Register) +
      encode('(u128,u64,(u64,u64))', [nonce, token, [start, revision]]) +
      (steps ? encode('(u16,Vec<u8>)', route) : '') +
      (targets.length ? encode('(u32,Vec<u64>)', [round, targets]) : '') +
      encode('(u64,u32,u16,u8,u32)', [epoch, 1, 1, 1, await expiry()]) +
      scope
    const fare = BigInt(price[1])
    const value = fare + fee * BigInt(targets.length)
    return { payload, value, fare }
  }
  const tx = ({ payload, value }) =>
    reg.api.tx.gear.sendMessage(reg.program, payload, 48000000000, value, true)
  return { build, tx, position, journey, exploration, totals, quote }
}

export async function verifyFrontier(fixture) {
  const { ctx, reg, c, head, receipt, status, born, send } = fixture
  const { alice, api, ws, keyring } = ctx
  const { build, tx, position, journey, exploration, totals, quote } = travelCalls(fixture)
  const start = c + 1
  const initial = await head()
  assert.deepEqual(
    await query(reg, e.SurveyLimits, initial, '(u16,u8,u8,u8)', 0, 8),
    [2, 10, 32, 8],
  )
  const pos = await position(1)
  assert.deepEqual(pos.slice(0, 2), [start, 0])
  assert.equal(await position(2), null)
  assert.equal(await quote(start, [1, [1]]), null)
  assert.equal(await quote(start, [1, [4]]), null)
  assert.equal(await quote(start, [257, Array(65).fill(0)]), null)
  await send(alice, h.Register, '(u128,u64,u32,Vec<u64>)', [8, 1, 1, [c + 2]], fee)
  assert.equal(await receipt(alice, 8), null)
  const path = Array.from({ length: 257 }, (_, i) => (i % 2 ? c : start))
  const denied = await build(9, 1, 0, path, [c - 2, c + 2])
  const gas = await ws.send('gear_calculateGasForHandle', [
    reg.owner,
    reg.program,
    denied.payload,
    Number(denied.value),
    true,
  ])
  assert(gas.min_limit < 48000000000)
  await submit(tx(denied), alice)
  assert.deepEqual((await position(1)).slice(0, 2), [start, 1])
  assert.deepEqual(await position(1, initial), pos)
  const j = await journey(1, 1)
  assert.deepEqual(replayRoute(j[3][0], j[5][0], hexToU8a(j[5][1])), path)
  assert.equal(BigInt(j[7]), denied.fare)
  const first = await paymentOrder(reg, await head(), reg.owner, '9')
  assert.equal(first.locked, denied.fare)
  assert.equal(first.business.refund, 2n * fee)
  assert.equal(first.payments[0].state, 'credited')
  assert.deepEqual((await exploration(alice, 9))[9], [
    [c - 2, 0, 0],
    [c + 2, 0, 0],
  ])
  console.log(
    'PASS 256-step round trip, rejected registration, credited refund and replay',
    gas.min_limit,
  )
  const stale = await build(10, 1, 0, [start, c])
  const valid = await build(11, 1, 1, [start, c])
  const rival = await build(12, 1, 1, [start, c])
  await submit(api.tx.utility.batchAll([tx(stale), tx(valid), tx(rival), tx(valid)]), alice)
  assert.deepEqual((await position(1)).slice(0, 2), [c, 2])
  assert.equal(await receipt(alice, 10), null)
  assert.equal(await receipt(alice, 12), null)
  assert.equal((await paymentOrder(reg, await head(), reg.owner, '11')).locked, valid.fare)

  // Fund seven disposable DEV signers. All eight messages compete in the same round.
  const others = Array.from({ length: 7 }, (_, i) => keyring.addFromUri('//Alice//travel' + i))
  await submit(
    api.tx.utility.batchAll(
      others.map((p) => api.tx.balances.transferKeepAlive(address(p), 100n * unit)),
    ),
    alice,
  )
  const actors = [alice, ...others]
  const arms = [1, -1, 256, -256]
  const ids = arms.map((d) => c + 2 * d)
  await Promise.all(
    others.map((pair, i) => born(pair, 1, c + arms[(i + 1) % 4], 'Guest' + (i + 1))),
  )
  const requests = await Promise.all(
    actors.map(async (pair, i) => {
      const token = await query(reg, h.TokenOf + address(pair).slice(2), await head(), 'u64')
      assert(token)
      const d = arms[i % 4]
      const route = i ? [c + d] : [c, c + d]
      return build(13, token, i ? 0 : 2, route, [ids[i % 4]])
    }),
  )
  await Promise.all(actors.map((p, i) => submit(tx(requests[i]), p)))
  const registered = await head()
  const held = await paymentOrder(reg, registered, reg.owner, '13')
  assert.equal(held.business.state, 1)
  assert.equal(held.locked, requests[0].fare)
  assert.equal((await money(reg, registered)).pending, 8n * fee)
  const leave = await build(14, 1, 3, [start, c])
  await submit(tx(leave), alice)
  for (let i = 0; i < 45 && (await status())[1] === 1; i++) await wait(2000)
  const settled = await head()
  const orders = await Promise.all(actors.map((p) => paymentOrder(reg, settled, address(p), '13')))
  assert(orders.every((o) => o.business.state === 2))
  assert.deepEqual(orders.flatMap((o) => o.business.ids).sort(), ids.slice().sort())
  assert.equal(
    orders.reduce((n, o) => n + o.business.refund, 0n),
    4n * fee,
  )
  assert(orders.flatMap((o) => o.payments).every((p) => p.state === 'credited'))
  assert.deepEqual((await position(1)).slice(0, 2), [c, 4])
  assert.deepEqual((await exploration(alice, 13)).slice(2, 6), [start, 3, 3, 1])
  const [locked, burned] = await totals()
  assert.equal(BigInt(locked), denied.fare + valid.fare + requests[0].fare + leave.fare)
  assert.equal(BigInt(burned), 0n)
  assert.equal((await money(reg, settled)).pending, 0n)
  console.log(
    'PASS 8 residents, 4 competing targets, move while pending, original arrival and exact settlement',
    locked,
  )
  return ids
}

// All eight arrivals are on different peninsulas. One known predecessor
// anchors each expedition. Exercise 10 + 5 + 5 + 4 + 3 + 2 + 2 + 1 signed targets.
export async function verifyFullRound(fixture, centers) {
  const { ctx, reg, head, born, status } = fixture
  const { alice, api, keyring, ws } = ctx
  const { build, tx, position } = travelCalls(fixture)
  const actors = centers.slice(1, 9).map((_, i) => keyring.addFromUri('//Alice//edge' + i))
  await submit(
    api.tx.utility.batchAll(
      actors.map((p) => api.tx.balances.transferKeepAlive(address(p), 100n * unit)),
    ),
    alice,
  )
  await Promise.all(actors.map((p, i) => born(p, 1, centers[i + 1] + 1, 'Edge' + i)))
  const tokens = await Promise.all(
    actors.map(async (p) => query(reg, h.TokenOf + address(p).slice(2), await head(), 'u64')),
  )
  assert(tokens.every(Boolean))
  for (const round of [2, 3]) {
    const requests = await Promise.all(
      tokens.map(async (token, i) => {
        const at = centers[i + 1] + 2
        // Exercise the longest valid arrival together with opening a round.
        // The round trip changes the revision even though the plot is unchanged.
        const route =
          round === 2
            ? i === 0
              ? Array.from({ length: 257 }, (_, j) => at - 1 - (j % 2))
              : [at - 1]
            : [at - 1, at]
        const ids =
          round === 2
            ? [at]
            : Array.from({ length: [10, 5, 5, 4, 3, 2, 2, 1][i] }, (_, j) => at + 1 + j).reverse()
        return build(round, token, round === 3 && i === 0 ? 1 : 0, route, ids, round)
      }),
    )
    const x = requests[0]
    const gas = await ws.send('gear_calculateGasForHandle', [
      address(actors[0]),
      reg.program,
      x.payload,
      Number(x.value),
      true,
    ])
    assert(gas.min_limit < 48000000000)
    await Promise.all(actors.map((p, i) => submit(tx(requests[i]), p)))
    for (let i = 0; i < 40 && (await status())[1] === round; i++) await wait(1500)
    const s = await status()
    assert.equal(s[1], round + 1)
    assert.equal(s[3], round === 2 ? 120 : 152)
    const at = await head()
    const orders = await Promise.all(
      actors.map((p) => paymentOrder(reg, at, address(p), String(round))),
    )
    assert(orders.every((o) => o.business.state === 2 && o.business.refund === 0n))
    assert.equal((await money(reg, at)).pending, 0n)
    assert.equal(
      orders.reduce((sum, order) => sum + order.locked, 0n),
      requests.reduce((sum, x) => sum + x.value, 0n),
    )
    assert.equal((await position(tokens[0], at))[1], round - 1)
    console.log(
      'PASS 8 residents, distinct revealed targets',
      round === 2 ? 8 : 32,
      'first message gas',
      gas.min_limit,
    )
  }
  for (const [i, token] of tokens.entries())
    assert.deepEqual((await position(token)).slice(0, 2), [centers[i + 1] + 2, i === 0 ? 2 : 1])
}
