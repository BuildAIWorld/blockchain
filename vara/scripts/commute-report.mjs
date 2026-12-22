// A single hot path can fail the per-action tail gate, never certify the whole budget.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { TypeRegistry } from '@polkadot/types'
import { u8aToHex } from '@polkadot/util'
import { decodeAddress } from '@polkadot/util-crypto'
import { charge } from './trace.mjs'
import { trialCode } from './stack-boundary.mjs'
import { deployedCode } from '../dist/foundationHeaders.js'

const reference = [
  '0x9e26893fc8459ecc4da5a55b04e79bcb3ad6378d8586f627d8331425bf9ac176',
  '0x175705cfc76ec075e2eec0509981d91978a23817842a2e573f68febe16f71fe3',
  '0x5bd530ae210690e865ba9a3e476f13cb237e4fa0d287a85a8f40b0a35875d7f1',
  '0xa94d05647b6d54cb281f58f11608640a2b6b3dac40894ca26343b12976e77960',
]
export const stats = (numbers) => {
  assert(numbers.length && numbers.every((n) => Number.isSafeInteger(n) && n >= 0))
  const sorted = numbers.toSorted((a, b) => a - b)
  const rank = (p) => sorted[Math.ceil((p * sorted.length) / 100) - 1]
  return { p50: rank(50), p95: rank(95), max: rank(100) }
}
export function series(rows, profile, stack = false) {
  const old = profile === 'social'
  const history = profile === 'history'
  assert(!stack || history)
  assert(old || history || profile === 'per-action')
  const select = (k) => rows.filter((x) => x.kind === k)
  for (const kind of ['environment', 'start', 'complete'])
    assert.equal(select(kind).length, 1, kind)
  assert.equal(select('failure').length, 0)
  const [env] = select('environment')
  const [start] = select('start')
  assert.equal(env.profile, old ? 'social' : 'world')
  assert.equal(start.profile, profile)
  assert.equal(start.load, 1)
  assert.equal(start.limit, 55000000000)
  assert.equal(start.scenario, 'origin-neighbours')
  assert.deepEqual(rows.at(-1), { kind: 'complete', profile, completed: 105 })
  const uploads = select('instrumentation')
  assert.deepEqual(
    uploads.map((r) => r.codeId),
    old
      ? reference
      : (stack ? trialCode : deployedCode).slice(0, history ? 10 : 7).map((r) => r.codeId),
  )
  assert.equal(uploads[old ? 1 : 4].id, start.program)
  const txs = select('transaction').filter((x) => x.action === 'move')
  const verified = select('verified')
  for (const list of [txs, verified]) {
    assert.equal(list.length, 105)
    assert.equal(new Set(list.map((v) => v.hash)).size, 105)
    assert.equal(new Set(list.map((v) => v.nonce)).size, 105)
  }
  const registry = new TypeRegistry()
  const accepted = new Map(verified.map((v) => [v.nonce, v]))
  const seen = new Set()
  let priorBlock = 0
  const samples = []
  for (const [i, tx] of txs.toSorted((a, b) => a.nonce - b.nonce).entries()) {
    const revision = i + (history ? 2 : 0)
    const { nonce, round, index, hash } = tx
    assert.equal(nonce, i + (history ? 100 : 2))
    assert.equal(round, 1 + Math.floor(i / 35))
    assert.equal(index, i % 35)
    assert.equal(tx.id, start.program)
    assert.equal(BigInt(tx.value), 100000000n)
    const row = accepted.get(nonce)
    assert(row && row.profile === profile && row.hash === hash)
    const cost = charge(tx, env.gasPrice)
    assert.deepEqual(row.cost, cost)
    assert(cost.block > priorBlock && cost.residual === '0')
    priorBlock = cost.block
    const key = [start.owner, nonce],
      dir = revision % 2,
      to = start.c + dir
    const messages = tx.events.filter(([event]) => event === 'MessageQueued')
    assert.equal(messages.length, 1)
    assert.deepEqual(row.position, [to, revision + 1, cost.gearBlock, key])
    assert.deepEqual(row.business, [23, 2, 0, [], 100000000, 0, 1])
    const [source, signer, destination] = messages[0][1]
    assert.equal(u8aToHex(decodeAddress(signer)), start.owner)
    assert.equal(destination, start.program)
    assert(!seen.has(source))
    seen.add(source)
    const dispatch = tx.events.filter(([name]) => name === 'MessagesDispatched')
    assert.equal(dispatch.length, 1)
    const [, statuses, changed] = dispatch[0][1]
    assert.deepEqual(statuses, { [source]: 'Success' })
    const writers = old ? [start.program] : [start.program, uploads[3].id]
    assert.deepEqual(changed.toSorted(), writers.toSorted())
    const pauses = tx.events
      .filter(([name]) => name === 'MessageWaited' || name === 'MessageWoken')
      .map(([name, [id]]) => [name, id])
    assert.deepEqual(
      pauses,
      old
        ? []
        : [
            ['MessageWaited', source],
            ['MessageWoken', source],
          ],
    )
    const end = row.trip[6][4]
    const stamp = [history ? 3 : 1, 1, 1, 1, end]
    const args = registry.createType(
      '(u128,u64,(u64,u64),(u16,Vec<u8>),(u64,u32,u16,u8,u32),(u32,u32))',
      [nonce, 1, [start.c + 1 - dir, revision], [1, [dir]], stamp, [0, 1]],
    )
    const move = deployedCode[4].headers['WorldMobility.Move']
    assert.equal(tx.payload, move + u8aToHex(args.toU8a()).slice(2))
    assert(tx.gas.min_limit > 0 && tx.gas.min_limit <= start.limit)
    const replies = tx.events.filter(
      ([name, [message]]) =>
        name === 'UserMessageSent' && message.details?.to === messages[0][1][0],
    )
    assert.equal(replies.length, 1)
    const [reply] = replies[0][1]
    assert.equal(reply.source, start.program)
    assert.equal(reply.destination, start.owner)
    assert.equal(reply.details.code.success, 'Manual')
    assert.equal(reply.payload, move.slice(0, 30) + (old ? '07' : '08') + '0002')
    assert.deepEqual(row.trip, [
      key,
      messages[0][1][0],
      cost.gearBlock,
      [start.c + 1 - dir, revision],
      to,
      [1, dir ? '0x01' : '0x00'],
      stamp,
      100000000,
      0,
    ])
    assert(end > cost.gearBlock)
    if (index >= 5)
      samples.push({
        round,
        gas: cost.paidGas,
        fee: Number(tx.fee),
        messages: cost.messages,
        blocks: cost.gearBlock - (end - 120),
        finalMs: cost.ms,
        verifiedMs: row.verifiedMs,
      })
  }
  const result = {
    count: samples.length,
    rounds: [1, 2, 3].map((i) => stats(samples.filter((x) => x.round === i).map((x) => x.gas))),
  }
  for (const metric of ['gas', 'fee', 'messages', 'blocks', 'finalMs', 'verifiedMs'])
    result[metric] = stats(samples.map((x) => x[metric]))
  return result
}
export function compareMoves(baseline, candidate) {
  const previous = series(baseline, 'social')
  const current = series(candidate, 'per-action')
  const [a, b] = [baseline, candidate].map((rows) => rows.find((r) => r.kind === 'environment'))
  assert.deepEqual({ ...a, profile: b.profile }, b)
  const [one, two] = [baseline, candidate].map((rows) => rows.find((r) => r.kind === 'start'))
  assert.equal(one.owner, two.owner)
  assert.notEqual(one.program, two.program)
  return {
    previous,
    current,
    medianRatio: current.gas.p50 / previous.gas.p50,
    tailRatio: current.gas.p95 / previous.gas.p95,
    withinMoveTail: current.gas.p95 * 100 <= previous.gas.p95 * 105,
  }
}
if (import.meta.main) {
  const load = (name) =>
    readFileSync(name, 'utf8')
      .split(/\r?\n/)
      .filter((x) => x.startsWith('M004 ') || x.startsWith('{"kind":'))
      .map((x) => JSON.parse(x.replace(/^M004 /, '')))
  console.log(JSON.stringify(compareMoves(load(process.argv[2]), load(process.argv[3])), null, 2))
}
