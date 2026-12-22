// Only called from isolated DEV fixtures. One transaction per block.
// Start the next signature after inclusion. Verify each result at finality.
import assert from 'node:assert/strict'
import { performance } from 'node:perf_hooks'
import { query } from '../dist/registry.js'
import { genesisHeaders, mobilityHeaders } from '../dist/genesisHeaders.js'
import { deployedCode } from '../dist/foundationHeaders.js'
import { record } from './measure.mjs'
import { charge } from './trace.mjs'

const fare = 100000000n
const limit = 55000000000
const tripType =
  'Option<((H256,u128),H256,u32,(u64,u64),u64,(u16,Vec<u8>),(u64,u32,u16,u8,u32),u128,u32)>'
const positionType = 'Option<(u64,u64,u32,Option<(H256,u128)>)>'
const receiptType = 'Option<(u8,u8,u32,Vec<u64>,u128,u128,u32)>'
// The world commitment affects the seed. Use the first origin pair in manifest
// order with the same plain walking cost both ways, without regenerating a seed.
export async function commuteCenter(centers, quote) {
  for (const center of centers) {
    const west = await quote(center + 1, [1, [0]])
    const east = await quote(center, [1, [1]])
    assert(west?.[0] === center && east?.[0] === center + 1)
    if (BigInt(west[1]) === fare && BigInt(east[1]) === fare) return center
  }
  throw Error('No matched plain route in this world')
}
export async function commute(
  { api, ws, alice },
  { costs, program, owner, encode, c, foundation, afterTransfer = false },
) {
  const reg = { api, ws, program, owner }
  const h = deployedCode[4].headers
  const route = foundation ? 8 : 7
  const mobility = (name) => (foundation ? h['WorldMobility.' + name] : mobilityHeaders[name])
  const receipt = foundation ? h['Settlement.Receipt'] : genesisHeaders.Receipt
  const gasPrice = api.consts.gearBank.gasMultiplier.toJSON().valuePerGas
  const base = (await api.rpc.chain.getFinalizedHead()).toHex()
  const read = (at, method, args, type, service = route) =>
    query(reg, method + args, at, type, 0, service)
  const token = encode('u64', 1)
  const pos = (at) => read(at, mobility('Position'), token, positionType)
  const initial = afterTransfer ? 2 : 0
  assert.deepEqual((await pos(base)).slice(0, 2), [c + 1, initial])
  for (const direction of [0, 1]) {
    const origin = c + 1 - direction
    const quoted = await read(
      base,
      mobility('QuoteRoute'),
      encode('(u64,(u16,Vec<u8>))', [origin, [1, [direction]]]),
      'Option<(u64,u128)>',
    )
    assert.equal(quoted[0], c + direction)
    assert.equal(BigInt(quoted[1]), fare)
  }
  const profile = afterTransfer ? 'history' : foundation ? 'per-action' : 'social'
  record({
    kind: 'start',
    profile,
    program,
    owner,
    base,
    c,
    load: 1,
    scenario: 'origin-neighbours',
    limit,
  })
  const pending = new Set()
  let failure,
    completed = 0
  const blocks = new Set()
  for (let i = 0; i < 105; i++) {
    const revision = initial + i
    if (failure) throw failure
    if (pending.size >= 8) await Promise.race(pending)
    const direction = revision % 2,
      origin = c + 1 - direction,
      to = c + direction
    const nonce = i + (afterTransfer ? 100 : 2)
    const until = Number((await api.query.gear.blockNumber()).toString()) + 120
    const stamp = [afterTransfer ? 3 : 1, 1, 1, 1, until]
    const args = encode('(u128,u64,(u64,u64),(u16,Vec<u8>),(u64,u32,u16,u8,u32),(u32,u32))', [
      nonce,
      1,
      [origin, revision],
      [1, [direction]],
      stamp,
      [0, 1],
    ])
    const payload = mobility('Move') + args
    const gas = await ws.send('gear_calculateGasForHandle', [
      owner,
      program,
      payload,
      Number(fare),
      true,
    ])
    assert(gas.min_limit > 0 && gas.min_limit <= limit)
    const tx = api.tx.gear.sendMessage(program, payload, limit, fare, true)
    const sent = performance.now()
    const included = Promise.withResolvers()
    let block
    const details = {
      id: program,
      nonce,
      round: Math.floor(i / 35) + 1,
      index: i % 35,
      payload,
      value: fare,
      gas,
    }
    const current = costs
      .execute(tx, alice, 'move', details, {
        included(hash) {
          block = hash
          included.resolve()
        },
        async verify(row) {
          const { hash, events } = row
          assert.equal(hash, block)
          assert(!blocks.has(hash))
          blocks.add(hash)
          const cost = charge(row, gasPrice)
          assert.equal(cost.residual, '0')
          const messages = events.filter(([name]) => name === 'MessageQueued')
          assert.equal(messages.length, 1)
          const source = messages[0][1][0]
          const [position, trip, business] = await Promise.all([
            pos(hash),
            read(hash, mobility('Journey'), encode('(u64,u64)', [1, revision + 1]), tripType),
            read(
              hash,
              receipt,
              encode('(H256,u128)', [owner, nonce]),
              receiptType,
              foundation ? 11 : 1,
            ),
          ])
          assert.deepEqual(position, [to, revision + 1, cost.gearBlock, [owner, nonce]])
          assert.deepEqual(trip.slice(0, 5), [
            [owner, nonce],
            source,
            cost.gearBlock,
            [origin, revision],
            to,
          ])
          assert.deepEqual(trip[5], [1, direction ? '0x01' : '0x00'])
          assert.deepEqual(trip[6], stamp)
          assert.equal(BigInt(trip[7]), fare)
          assert.deepEqual(business, [23, 2, 0, [], Number(fare), 0, 1])
          record({
            kind: 'verified',
            profile,
            nonce,
            hash,
            position,
            trip,
            business,
            cost,
            verifiedMs: Math.round(performance.now() - sent),
          })
          completed++
        },
      })
      .catch((error) => {
        failure ??= error
        record({ kind: 'failure', nonce, block, error: String(error) })
        included.reject(error)
      })
      .finally(() => pending.delete(current))
    pending.add(current)
    await included.promise
  }
  await Promise.all(pending)
  if (failure) throw failure
  assert.equal(completed, 105)
  record({ kind: 'complete', profile, completed })
}
