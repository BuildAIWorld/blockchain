// Reconcile captured SCALE inputs and final-block events with independently read
// state. A successful utility.batchAll alone says nothing about Gear completion.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { TypeRegistry } from '@polkadot/types'
import { blake2AsHex, decodeAddress } from '@polkadot/util-crypto'
import { hexToU8a, stringToU8a, u8aConcat, u8aToHex } from '@polkadot/util'
import { selector, foundationAbi } from '../dist/foundation.js'
import { deployedCode } from '../dist/foundationHeaders.js'

const registry = new TypeRegistry()
const schema = {
  birth: [3, 'Birth.Apply', '(u128,u64,Text,u32,u8,u32,u32,(u32,u32),Option<(u32,H256)>)'],
  say: [6, 'Conversation.Say', '(u64,u64,u64,u64,u64,u32,Text)'],
  move: [
    4,
    'WorldMobility.Move',
    '(u128,u64,(u64,u64),(u16,Vec<u8>),(u64,u32,u16,u8,u32),(u32,u32))',
  ],
  transfer: [3, 'Residents.Handover', '(u128,u8,u64,H256,u64,(u64,u32),u32,(u32,u32))'],
  close: [4, 'Recovery.Close', '(H256,u128)'],
}
const digest = /^0x[0-9a-f]{64}$/
const unit = 1e12
const same = assert.deepEqual
function callsAt(batch, peers, methods) {
  const queued = batch.gear.filter(([name]) => name === 'MessageQueued').map(([, args]) => args)
  const sent = batch.gear.filter(([name]) => name === 'UserMessageSent').map(([, [m]]) => m)
  same([queued.length, batch.calls.length], [methods.length, methods.length])
  return methods.map((name, i) => {
    const [role, key, type] = schema[name]
    const { header, service } = selector(role, key)
    const [id, signer, dest, handle] = queued[i]
    const [to, payload, gas, value, keep] = batch.calls[i]
    same(
      [u8aToHex(decodeAddress(signer)), dest, handle, to, keep],
      [batch.signer, peers[role], { handle: null }, peers[role], true],
    )
    assert.equal(payload.slice(0, 34), header)
    const encoded = registry.createType(type, hexToU8a('0x' + payload.slice(34)))
    assert.equal(encoded.toHex().slice(2), payload.slice(34))
    const replies = sent.filter((m) => m.details?.to === id)
    if (batch.label === 'interrupted') {
      assert.equal(replies.length, 0)
      assert(batch.gear.some(([name, [key]]) => name === 'MessageWaited' && key === id))
      return { name, id, args: encoded.toJSON(), gas, value }
    }
    assert.equal(replies.length, 1)
    const [reply] = replies
    same([reply.destination, reply.source], [batch.signer, to])

    same(reply.details.code, { success: 'Manual' })
    assert.equal(reply.value, 0)
    assert.equal(
      reply.payload.slice(0, 34),
      header.slice(0, 30) + service.toString(16).padStart(2, '0') + '00',
    )
    assert.match(reply.payload, /^0x[0-9a-f]{34}$/)
    return {
      name,
      id,
      args: encoded.toJSON(),
      value,
      gas,
      result: parseInt(reply.payload.slice(34), 16),
    }
  })
}

export function interleave(rows) {
  const select = (kind) => rows.filter((r) => r.kind === kind)
  const one = (kind) => {
    const list = select(kind)
    assert.equal(list.length, 1)
    return list[0]
  }
  const { world, start, fare, peers, first, owner, receiver } = one('start')
  const ready = one('ready')
  assert.match(first, digest)
  assert.equal(ready.abi, foundationAbi(deployedCode.map((c) => c.codeId)))
  same(ready.programs, peers)
  same(world.registry, peers[0])
  same(
    peers,
    deployedCode.map(({ codeId }) =>
      blake2AsHex(
        u8aConcat(stringToU8a('program_from_user'), hexToU8a(codeId), hexToU8a(world.world)),
      ),
    ),
  )
  assert.notEqual(owner, receiver)
  same(
    select('guests').map((r) => r.count),
    [4, 8, 12, 16, 20, 24, 28, 32],
  )
  const reads = select('reads')
  same(
    reads.map((r) => [r.phase, r.population, r.visible, r.lines, r.plot]),
    [
      ['empty', 0, 0, 0, start],
      ['populated', 33, 33, 1, start],
      ['restored', 33, 33, 1, start],
    ],
  )
  const batches = select('batch')
  const observations = select('observed')
  const originals = new Map()
  let height = reads[0].block
  let east = [],
    west = [],
    rate = [0, 0]
  let position, birth
  let approved = 0,
    rejected = 0
  const seen = new Set()
  const requests = new Map()
  function step(label, signer, controller, epoch, mask, ...methods) {
    const batch = batches.shift()
    const row = observations.shift()
    same([batch.label, row.label, batch.signer, row.person.at], [label, label, signer, batch.hash])
    assert.match(batch.hash, digest)
    assert(height < batch.block && !seen.has(batch.hash))
    seen.add(batch.hash)
    height = batch.block
    const calls = callsAt(batch, peers, methods)
    originals.set(label, row)
    const { person, orders } = row
    if (label === 'birth') {
      const [a] = calls
      birth = person.birth
      same(birth.slice(0, 3), [owner, peers[0], peers[3]])
      same(birth[3], [1, start, height, birth[3][3], a.id, 'Traveller', 24, 0])
      assert(birth[3][3] > 0)
      same(
        [a.value, a.result, a.args],
        [unit, 1, [1, start, 'Traveller', 24, 0, 1, a.args[6], [0, 1], null]],
      )
      position = [start, 0, height, null]
    }
    same(
      [person.id, person.birth, person.controller, person.inventory],
      [1, birth, [controller, epoch, 0, mask], [0, 0, 0]],
    )
    for (const call of calls) {
      if (call.name === 'say') {
        assert.equal(call.value, 0)
        const [id, version, plot, revision, previous, end, text] = call.args
        assert.equal(id, 1)
        if (call.result === 1) {
          assert(
            !mask &&
              version === epoch &&
              signer === controller &&
              plot === position[0] &&
              revision === position[1],
          )
          assert(
            previous === rate[0] &&
              height < end &&
              height - rate[1] >= 5 &&
              Buffer.byteLength(text) <= 180,
          )
          const seq = previous + 1
          const timestamp = (plot === start ? row.east : row.west)[0].timestamp
          assert(timestamp > birth[3][3])
          const line = {
            seq,
            plot,
            serial: 1,
            epoch: String(epoch),
            revision,
            block: height,
            timestamp,
            text,
          }
          if (plot === start) east = [line, ...east]
          else west = [line, ...west]
          rate = [seq, height]
          approved++
        } else {
          assert.equal(call.result, 0)
          rejected++
        }
      } else if (call.name === 'transfer') {
        const action = mask ? 7 : 8
        const v = mask ? epoch : epoch - 1
        const target = mask ? (controller === owner ? receiver : owner) : controller
        same(
          [call.value, call.result, call.args],
          [
            mask ? unit : 0,
            1,
            [v * 10 + action, action, 1, target, mask ? 0 : v, [v, 1], call.args[6], [0, 1]],
          ],
        )
        assert(call.args[6] > height)
      } else if (call.name === 'move') {
        const [n, token, origin, path, quote, scope] = call.args
        const d = label === 'two-moves' ? 0 : 1
        const version = label === 'old-signer' ? 2 : n >= 50 ? 3 : 1
        same(
          [token, origin, path, quote, scope, call.value],
          [1, [start - d, d], [1, '0x0' + d], [version, 1, 1, 1, quote[4]], [0, 1], fare[d]],
        )
        assert(quote[4] > height && !requests.has(n))
        requests.set(n, { ...call, height, end: quote[4] })
        if (call.result === 2) position = [start - 1 + d, d + 1, height, [owner, n]]
      } else if (call.name === 'close') same([call.value, call.args], [0, [owner, 50]])
    }
    same([person.position, row.east, row.west, row.rate], [position, east, west, rate])
    return { calls, orders, batch }
  }
  const project = batches[0].gear.find(
    ([name, [m]]) => name === 'UserMessageSent' && m.value === unit / 2,
  )[1][0].destination
  const refunded = new Set()
  function settled(row, n, success, batch, closedBy) {
    const req = requests.get(n)
    const { value, id, end } = req
    const paid = success ? value : 0
    const refund = value - paid
    same(
      [row.at, row.role, row.world, row.payer, row.nonce, row.pending],
      [batch.hash, 4, world.world, owner, String(n), null],
    )
    same(row.receipt, [23, success ? 2 : 0, 0, [], paid, refund, 1])
    same(row.terms, [1, end, 1, 0, [], success ? height : 0, success ? height : 0, project, 0])
    const payments = []
    if (!success) {
      const sent = row.payments[0].sent
      assert(!refunded.has(sent[0]))
      refunded.add(sent[0])
      same(sent[1], height)
      same(row.payments, [
        { index: 0, kind: 2, to: owner, value: String(value), attempts: 1, sent },
      ])
      payments.push([2, owner, value, 1, sent])
      const payouts = batch.gear.filter(
        ([name, [m]]) => name === 'UserMessageSent' && m.source === peers[4] && m.value > 0,
      )
      same(
        payouts.map(([, [m]]) => [m.id, m.destination, m.value]),
        [[sent[0], owner, value]],
      )
    } else same(row.payments, [])
    same(row.order, [id, req.height, value, [closedBy ?? id, height], paid, payments])
  }

  step('birth', owner, owner, 1, 0, 'birth')
  const firstSay = step('same-cursor', owner, owner, 1, 0, 'say', 'say')
  same(
    firstSay.calls.map((c) => c.args.slice(0, 5)),
    [
      [1, 1, start, 0, 0],
      [1, 1, start, 0, 0],
    ],
  )
  same(
    firstSay.calls.map((c) => c.args[6]),
    ['First', 'Second'],
  )
  same(firstSay.calls.map((c) => c.result).sort(), [0, 1])
  for (const r of reads.slice(1)) same([r.hash, r.block], [firstSay.batch.hash, height])
  const bad = step('invalid', owner, owner, 1, 0, 'say', 'say', 'say')
  same(
    bad.calls.map((c) => c.result),
    [0, 0, 0],
  )
  same(
    bad.calls.map((c) => c.args[4]),
    [0, 1, 1],
  )
  assert(bad.calls[1].args[5] < height)
  assert.equal(Buffer.byteLength(bad.calls[2].args[6]), 183)
  const concurrent = step('two-moves', owner, owner, 1, 0, 'move', 'move')
  same(concurrent.calls.map((c) => c.result).sort(), [0, 2])
  for (const [i, n] of [2, 3].entries())
    settled(concurrent.orders[i], n, requests.get(n).result === 2, concurrent.batch)
  const rev = step('revision', owner, owner, 1, 0, 'say', 'say')
  same(
    rev.calls.map((c) => [c.args[2], c.args[3], c.result]),
    [
      [start, 0, 0],
      [start - 1, 1, 1],
    ],
  )
  assert.equal(Buffer.byteLength(rev.calls[1].args[6]), 180)
  const offer = step('offer-move', owner, owner, 1, 8, 'move', 'transfer', 'say')
  same(
    offer.calls.map((c) => c.result),
    [0, 1, 0],
  )
  settled(offer.orders[0], 4, false, offer.batch)
  step('accept', receiver, receiver, 2, 0, 'transfer')
  const denied = step('old-signer', owner, receiver, 2, 0, 'say', 'move')
  same(
    denied.calls.map((c) => c.result),
    [0, 0],
  )
  assert.equal(denied.calls[0].args[1], 2)
  settled(denied.orders[0], 5, false, denied.batch)
  same(step('new-signer', receiver, receiver, 2, 0, 'say').calls[0].result, 1)
  step('return-offer', receiver, receiver, 2, 8, 'transfer')
  step('return', owner, owner, 3, 0, 'transfer')
  const stale = step('stale-epoch', owner, owner, 3, 0, 'say', 'move', 'say')
  same(
    stale.calls.map((c) => c.result),
    [0, 0, 1],
  )
  same([stale.calls[0].args[1], stale.calls[2].args[1]], [1, 3])
  settled(stale.orders[0], 6, false, stale.batch)
  const waiting = step('interrupted', owner, owner, 3, 1, 'move')
  const req = requests.get(50)
  assert.equal(req.gas, 14500000000)
  const [pending] = waiting.orders
  same(pending, {
    at: waiting.batch.hash,
    world: world.world,
    role: 4,
    payer: owner,
    nonce: '50',
    receipt: null,
    pending: [req.id, [23, 1, 3, 1, req.end, req.value], pending.pending[2]],
    order: null,
    terms: null,
    payments: [],
  })
  assert.match(pending.pending[2], digest)
  for (const [label, prior] of [
    ['restored-first', 'same-cursor'],
    ['restored-checkpoint', 'interrupted'],
  ])
    same(observations.shift(), { ...originals.get(prior), label })
  const closed = step('close-twice', owner, owner, 3, 0, 'close', 'close')
  assert(height >= req.end)
  same(
    closed.calls.map((c) => c.result),
    [1, 1],
  )
  settled(closed.orders[0], 50, false, closed.batch, closed.calls[0].id)
  const credit = one('credit').credit
  same(
    [
      credit.program,
      credit.wallet,
      credit.source,
      credit.nonce,
      credit.business.refund,
      credit.payments.length,
    ],
    [peers[4], owner, req.id, '50', String(req.value), 1],
  )
  const payment = credit.payments[0]
  same(
    [
      payment.state,
      payment.credit.hash,
      payment.credit.block,
      payment.recipient,
      payment.attempts,
      payment.message,
      payment.value,
    ],
    [
      'credited',
      closed.batch.hash,
      height,
      owner,
      1,
      closed.orders[0].payments[0].sent,
      String(req.value),
    ],
  )
  const resume = step('resume', owner, owner, 3, 0, 'move', 'close')
  same(
    resume.calls.map((c) => c.result),
    [2, 1],
  )
  same(resume.orders[0], { ...closed.orders[0], at: resume.batch.hash })
  assert(!resume.batch.gear.some(([kind, [m]]) => kind === 'UserMessageSent' && m.value > 0))
  settled(resume.orders[1], 51, true, resume.batch)
  same([batches, observations, one('complete').hash], [[], [], resume.batch.hash])
  return {
    batches: seen.size,
    approved,
    rejected,
    refunded: refunded.size,
    position,
    restored: firstSay.batch.hash,
    credit: payment.credit,
  }
}
if (import.meta.main)
  console.log(
    JSON.stringify(
      interleave(
        readFileSync(process.argv[2], 'utf8')
          .trim()
          .split('\n')
          .map((s) => JSON.parse(s)),
      ),
    ),
  )
