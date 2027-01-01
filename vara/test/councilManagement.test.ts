import { test } from 'node:test'
import assert from 'node:assert/strict'
import { TypeRegistry } from '@polkadot/types'
import { u8aToHex } from '@polkadot/util'
import { blake2AsHex } from '@polkadot/util-crypto'
import { defaultTiming, selector, type Foundation, type Role } from '../sdk/foundation.js'
import type { Intent, Pin, World, RuleSchedule } from '../sdk/councilTypes.js'
import type { Registry } from '../sdk/registry.js'
import { buildPlan, gearPlan, samePreview } from '../sdk/councilPlan.js'
import { managementEffect, programReply } from '../sdk/councilEffects.js'
import { prepareRuleSchedule } from '../sdk/publicCouncil.js'

const registry = new TypeRegistry()
const key = (n: number) => '0x' + n.toString(16).padStart(2, '0').repeat(32)
const leader = key(51),
  finance = key(52),
  voter = key(53),
  tech = key(54),
  proposal = key(55)
const encode = (type: string, value: unknown) =>
  u8aToHex(registry.createType(type, value).toU8a()).slice(2)
function fixture() {
  const peers = Array.from({ length: 11 }, (_, i) => key(i + 1))
  const charter = { founder: leader, committee: [key(60), key(61)] }
  const pin = {
    abi: 44,
    survey: [4, 4, 8],
    deployment: 44,
    codes: peers.slice(),
    root: { charter, origin: key(63) },
  } as Pin
  const w = {
    hash: key(64),
    gear: 120,
    native: 123,
    deadline: 125,
    governance: {
      stage: 1,
      missing: [],
      delivery: 0,
      offices: [
        { role: 1, holder: tech, epoch: 2 },
        { role: 2, holder: leader, epoch: 3 },
      ],
    },
    capabilities: { management: true, scheduleRules: true },
    rules: { version: 1, next: null, explore:'0.01', buy:'1',birth:'1',transfer:'1',travel:'0.0001',burns:[10000,5000,5000,5000,10000],windows:[200,8,600,5,120,4,8] },
    vault: { finance, received: '4', deposited: '4', available: '3' },
  } as World
  const reads: Record<string, unknown> = {
    'Rounds.RoundTerms': [1, 8, 4, 8, null],
    'Vault.BurnOrder': null,
    'Stake.Position': null,
    'Stake.Terms': [300, '1000000000000'],
    'Residents.Controller': [voter, 2],
    'Governance.Voter': null,
    'Governance.Ballots': [],
  }
  const client = {
    timing: defaultTiming,
    peers,
    charter: [leader, charter.committee],
    snapshot: async (at: string) => ({
      at,
      world: pin.root.origin,
      storage: async () => [[[-128,-128], '0x'+'00'.repeat(46)]],
      encode,
      read: async (_role: Role, method: string) => {
        assert.ok(Object.hasOwn(reads, method), method)
        return reads[method]
      },
    }),
    target(role: Role, method: never, args = '') {
      const { header, service } = selector(role, method)
      return { program: peers[role], payload: header + args, service }
    },
  } as unknown as Foundation
  const messages: { target: string; payload: string; gas: number; value: bigint }[] = []
  const reg = {
    api: {
      tx: {
        gear: {
          sendMessage(target: string, payload: string, gas: number, value: bigint) {
            messages.push({ target, payload, gas, value })
            return {
              method: { hash: { toHex: () => blake2AsHex(payload) } },
              paymentInfo: async () => ({ partialFee: { toBigInt: () => 1n } }),
            }
          },
        },
      },
    },
  } as unknown as Registry
  const plan = async (who: string, intent: Intent) =>
    (
      await buildPlan(reg, pin, w, who, intent, (reg, pin, w, who, intent) =>
        gearPlan(reg, pin, w, who, intent, {
          client,
          reader: { change: async () => null, motion: async () => null },
        }),
      )
    ).preview
  return { plan, reads, messages, peers, pin, w, client }
}
test('G1 preparation keeps the draft ID and recomputes bounds from rule notice and settlement', () => {
  const { w, messages } = fixture()
  w.rules.notice = defaultTiming[6]
  w.limitNotice = 500
  const draft = prepareRuleSchedule(w, 600)
  assert.match(draft.hash, /^0x[0-9a-f]{64}$/)
  assert.notEqual(draft.hash, key(0))
  assert.notEqual(prepareRuleSchedule(w, 600).hash, draft.hash)
  assert.deepEqual(draft, {
    hash: draft.hash,
    parent: 1,
    gear: 120,
    deadline: 125,
    notice: 12,
    earliest: 132,
    latest: 0xffffffff - 600,
    recommended: 252,
  })
  w.gear++
  w.deadline = 310
  const updated = prepareRuleSchedule(w, 750, draft)
  assert.equal(updated.hash, draft.hash)
  assert.equal(updated.earliest, 310)
  assert.equal(updated.recommended, 430)
  assert.equal(updated.latest, 0xffffffff - 750)
  assert.equal(draft.recommended, 252)
  assert.equal(messages.length, 0)
})

test('G1 preparation distinguishes a short signing margin from an impossible schedule', () => {
  const { w } = fixture()
  w.rules.notice = 12
  const latest = 0xffffffff - 600
  w.deadline = latest - 120
  const draft = prepareRuleSchedule(w, 600)
  assert.equal(draft.recommended, latest)
  w.deadline++
  assert.equal(prepareRuleSchedule(w, 600, draft).recommended, null)
  w.deadline = latest
  assert.equal(prepareRuleSchedule(w, 600, draft).earliest, latest)
  assert.throws(() => prepareRuleSchedule(w, 601, draft), /START/)
  w.gear = 0xffffffff
  assert.throws(() => prepareRuleSchedule(w, 1, draft), /START/)
})

test('G1 preparation fails closed on missing data, pending rules and invalid draft reuse', () => {
  const { w } = fixture()
  const prepare = () => prepareRuleSchedule(w, 600)
  assert.throws(prepare, /WORLD_RULES/)
  w.rules.notice = 12
  const previous = prepare()
  for (const ttl of [0, -1, 1.5, 2 ** 32, NaN])
    assert.throws(() => prepareRuleSchedule(w, ttl), /WINDOW/)
  for (const hash of [key(0), '0x01', ''])
    assert.throws(() => prepareRuleSchedule(w, 600, { ...previous, hash }), /HASH/)
  w.rules.version++
  assert.throws(() => prepareRuleSchedule(w, 600, previous), /PARENT/)
  w.rules.version = 0xffffffff
  assert.throws(prepare, /PARENT/)
  w.rules.version = 1
  w.rules.next = 300
  assert.throws(prepare, /PARENT/)
  w.rules.next = null
  w.governance!.stage = 2
  assert.throws(prepare, /NOT_AUTHORIZED/)
  w.governance!.stage = 1
  w.rules.windows = undefined
  assert.throws(prepare, /RULES/)
})

test('G1 preparation never falls back to a weak or zero ID when secure randomness fails', (t) => {
  const { w } = fixture()
  w.rules.notice = 12
  const previous = prepareRuleSchedule(w, 600)
  const random = t.mock.method(globalThis.crypto, 'getRandomValues', (bytes: Uint8Array) => bytes)
  assert.throws(() => prepareRuleSchedule(w, 600), /HASH/)
  random.mock.mockImplementation(() => { throw Error('UNAVAILABLE') })
  assert.throws(() => prepareRuleSchedule(w, 600), /UNAVAILABLE/)
  assert.equal(prepareRuleSchedule(w, 600, previous).hash, previous.hash)
  assert.equal(random.mock.callCount(), 2)
})

test('An auto-prepared fee edit still requires the leader and a current signing window', async () => {
  const { plan, w, messages } = fixture()
  w.rules.notice = defaultTiming[6]
  const draft = prepareRuleSchedule(w, w.rules.windows![2])
  const intent: Intent = {
    action: 'scheduleRules',
    hash: draft.hash,
    rules: {
      parent: draft.parent,
      start: draft.recommended!,
      prices: ['0.02', w.rules.buy, w.rules.birth, w.rules.transfer, w.rules.travel!],
      burns: w.rules.burns!,
      windows: w.rules.windows!,
    },
  }
  await assert.rejects(plan(tech, intent), /NOT_AUTHORIZED/)
  const preview = await plan(leader, intent)
  assert.equal(preview.intent.hash, draft.hash)
  assert.equal(preview.effectiveAfter, draft.recommended)
  w.gear += 121
  await assert.rejects(plan(leader, intent), /START/)
  assert.equal(messages.length, 1)
})

test('G1 rule schedule binds five prices and burns plus seven windows, active parent and lifecycle notice', async () => {
  const { plan, reads, messages, peers, pin } = fixture()
  peers[10] = key(0)
  pin.codes.pop()
  const rules: RuleSchedule = {
    parent: 1,
    start: 132,
    prices: ['0', '1', '2', '3.000000000001', '0.00000000001'],
    burns: [0, 10000, 50, 500, 5],
    windows: [200, 8, 600, 5, 120,4,8],
  }
  const intent: Intent = { action: 'scheduleRules', hash: proposal, rules }
  await assert.rejects(plan(tech, intent), /NOT_AUTHORIZED/)
  await assert.rejects(plan(leader, { ...intent, hash: key(0) }), /HASH/)
  for (const invalid of [
    { start: 131 },
    { parent: 2 },
    { start: 0xffffffff },
    { prices: ['1'] },
    { burns: [10001, 0, 0, 0, 0] },
    { windows: [1, 1, 1, 1, 1] },
    { windows: [1, 1, 1, 1, 1, 1, 8] },
    { windows: [1, 1, 1, 1, 1, 2, 0xffffffff] },
    { prices: ['1', '1', '1', '1', '0.000000000001'] },
  ])
    await assert.rejects(
      plan(leader, { ...intent, rules: { ...rules, ...invalid } as RuleSchedule }),
    )
  assert.equal(messages.length, 0)
  const p = await plan(leader, intent)
  assert.equal(p.target, peers[7])
  assert.equal(
    messages[0]!.payload,
    selector(7, 'Governance.ScheduleWorldRules').header +
      encode('(H256,u32,u32,[u128;5],[u16;5],[u32;7])', [
        proposal,
        1,
        132,
        [0, 1e12, 2e12, 3000000000001n, 10],
        rules.burns,
        rules.windows,
      ]),
  )
  reads['Rounds.RoundTerms'] = [1, 8, 4, 8, 200]
  await assert.rejects(plan(leader, intent), /PARENT/)
  await assert.rejects(plan(leader, { action: 'deposit', value: '1' }), /VAULT/)
})
test('burn scheduling and cancellation use governance; vault checks finance and exact cutoff', async () => {
  const { plan, messages, reads, peers, w } = fixture()
  const schedule: Intent = { action: 'scheduleBurn', hash: proposal, value: '3', delay: 1 }
  await assert.rejects(plan(finance, schedule), /NOT_AUTHORIZED/)
  await assert.rejects(plan(leader, { ...schedule, value: '3.000000000001' }), /AMOUNT/)
  assert.equal((await plan(leader, schedule)).target, peers[7])
  assert.equal(messages[0]!.value, 0n)
  reads['Vault.BurnOrder'] = [3000000000000, 119, 121, 0, 1]
  await assert.rejects(plan(leader, schedule), /DUPLICATE/)
  const burn = (action: Intent['action'], who = voter) => plan(who, { action, hash: proposal })
  assert.equal((await burn('cancelBurn', leader)).target, peers[7])
  await assert.rejects(burn('confirmBurn', leader))
  assert.equal((await burn('confirmBurn', finance)).target, peers[10])
  await assert.rejects(burn('executeBurn'), /EARLY/)
  w.gear++
  await assert.rejects(burn('cancelBurn', leader))
  assert.equal((await burn('executeBurn')).target, peers[10])
  reads['Vault.BurnOrder'] = [3000000000000, 119, 121, 121, 3]
  await assert.rejects(burn('executeBurn'), /BURN_ORDER/)
})
test('vault payment separates attached value from spend and rechecks available balance', async () => {
  const { plan, messages, peers, w, client } = fixture()
  const deposit: Intent = { action: 'deposit', value: '0.000000000001' }
  const p = await plan(voter, deposit)
  assert.equal(messages[0]!.value, 1n)
  assert.equal(await managementEffect(client, w, w, p, deposit), false)
  assert.equal(
    await managementEffect(
      client,
      w,
      { ...w, vault: { ...w.vault!, deposited: '4.000000000001' } },
      p,
      deposit,
    ),
    true,
  )
  const spend: Intent = { action: 'spend', target: voter, value: '2' }
  await assert.rejects(plan(leader, spend))
  const before = await plan(finance, spend)
  assert.equal(messages[1]!.value, 0n)
  w.vault!.available = '2'
  assert.ok(!samePreview(before, await plan(finance, spend), w.native))
  for (const target of [key(0), finance, peers[3]])
    await assert.rejects(plan(finance, { action: 'transferFinance', target }))
})
test('stake amount comes from the contract; voter requires controller, notice, term and distinct token/wallet', async () => {
  const { reads, plan, messages, pin } = fixture()
  const intent: Intent = { action: 'enrollVoter', token: '18446744073709551615', version: '2' }
  await assert.rejects(plan(voter, { action: 'lockStake', value: '2' }), /STAKE_TERMS/)
  await plan(voter, { action: 'lockStake' })
  assert.equal(messages[0]!.value, 1000000000000n)
  await assert.rejects(plan(voter, intent), /STAKE/)
  reads['Stake.Position'] = [100, 400]
  await assert.rejects(plan(voter, { action: 'withdrawStake' }), /EARLY/)
  await assert.rejects(plan(voter, { ...intent, token: '18446744073709551616' }), /U64/)
  await assert.rejects(plan(voter, { ...intent, version: '1' }), /VERSION/)
  await assert.rejects(plan(leader, intent), /CONTROLLER/)
  await plan(voter, intent)
  const vote: Intent = { ...intent, action: 'voteStage' }
  reads['Governance.Voter'] = [voter, 2, 115, 400]
  await assert.rejects(plan(voter, vote), /VOTER/)
  reads['Governance.Voter'] = [voter, 2, 114, 179]
  await assert.rejects(plan(voter, vote), /TERM/)
  reads['Governance.Voter'] = [voter, 2, 114, 180]
  await plan(voter, vote)
  reads['Governance.Ballots'] = [[1, voter, 2, 120]]
  await assert.rejects(plan(voter, vote), /DUPLICATE/)
  pin.root.charter.committee = [key(0), key(0)]
  await assert.rejects(plan(voter, vote), /COMMITTEE/)
})
test('review nomination excludes reserved recipients; replies bind origin, request, route and SCALE result', async () => {
  const { plan, peers } = fixture()
  const intent: Intent = { action: 'transferReview', target: voter }
  await assert.rejects(plan(leader, intent))
  await assert.rejects(plan(tech, { ...intent, target: peers[6] }), /SUCCESSOR/)
  const p = await plan(tech, intent)
  const header = JSON.parse(p.authorization).reply
  const reply = {
    source: p.target,
    destination: tech,
    payload: header + '01',
    details: { to: proposal, code: { success: 'Manual' } },
  }
  assert.equal(programReply(reply, proposal, p)?.program, 'accepted')
  assert.equal(programReply({ ...reply, payload: header + '00' }, proposal, p)?.program, 'rejected')
  assert.equal(programReply({ ...reply, payload: header + '0100' }, proposal, p), undefined)
  assert.equal(programReply(reply, key(5), p), undefined)
  assert.equal(programReply({ ...reply, source: voter }, proposal, p), undefined)
})

test('retries bind the unpaid transfer and preserve a full-width order nonce', async () => {
  const { plan, reads, messages, peers } = fixture()
  const nonce = (2n ** 128n - 1n).toString()
  const intent: Intent = { action: 'retryPayment', ledger: 4, payer: voter, nonce, index: 0 }
  const payment = [1, finance, '1000000000001', 1, null]
  reads['Settlement.Order'] = [key(1), 5, '1000000000001', null, 0, [payment]]
  const preview = await plan(voter, intent)
  assert.equal(preview.target, peers[4])
  assert.equal(JSON.parse(preview.authorization).evidence.amount, '1.000000000001')
  assert.equal(
    messages[0]?.payload,
    selector(4, 'Settlement.RetryPayment').header + encode('(H256,u128,u8)', [voter, nonce, 0]),
  )
  await assert.rejects(plan(voter, { ...intent, ledger: 7 }), /LEDGER/)
  await assert.rejects(plan(voter, { ...intent, nonce: (2n ** 128n).toString() }), /NONCE/)
  reads['Settlement.Order'] = [key(1), 5, 0, null, 0, [[1, finance, 1, 2, [key(4), 6]]]]
  await assert.rejects(plan(voter, intent), /ALREADY_SENT/)
})

test('reject premature action closure and already delivered stock before preview', async () => {
  const { plan, reads, peers } = fixture()
  const intent: Intent = { action: 'closeAction', payer: voter, ledger: 5, nonce: '7' }
  reads['Recovery.Outstanding'] = [key(1), [1, 2, 3, 4, 121, 10], key(2)]
  await assert.rejects(plan(voter, intent), /NOT_EXPIRED/)
  reads['Recovery.Outstanding'] = [key(1), [1, 2, 3, 4, 120, 10], key(2)]
  assert.equal((await plan(voter, intent)).target, peers[5])
  reads['Delivery.Receipt'] = [key(5), null]
  await assert.rejects(
    plan(voter, { action: 'deliverStock', point: { x: -128, z: -128 } }),
    /STOCK/,
  )
})

import { subject, decodeLimits, matchesLimit } from '../sdk/councilLimits.js'
import { permissions } from '../sdk/councilCapabilities.js'

test('limit schedules bind leader, review, parent, height and the five quantities', async () => {
  const { w, pin, plan, messages, reads } = fixture()
  const current = { version: 3, start: 80, scheduled: 68, decision: key(77),
    values: { survey: 20, entries: 64, players: 8, buy: 12, steps: 256 } }
  w.limits = { current, round: current, next: null, hard: current.values,
    playersUsed: 2, entriesUsed: 13, remaining: 51 }
  w.limitNotice = 12
  Object.assign(w.governance!, { motions: [], changes: [], latest: 0 })
  const limits = { parent: 3, start: 180, values: { survey: 15, entries: 45, players: 6, buy: 1024, steps: 4096 } }
  const intent: Intent = { action: 'scheduleLimits', limits }
  const body = '03000000b40000000f2d0600040010'
  assert.equal(subject(limits), '0x' + body + '00'.repeat(17))
  assert.deepEqual(decodeLimits(subject(limits)), limits)
  assert.throws(() => decodeLimits(subject(limits).slice(0, -1) + '1'))
  assert(permissions({ s: w, pin }, leader).actions.includes('scheduleLimits'))
  await assert.rejects(plan(tech, intent))
  for (const x of [{ parent: 1 }, { start: 131 }, { values: current.values },
    { values: { ...limits.values, buy: 1025 } }, { values: { ...limits.values, steps: 4097 } },
    ...['survey','entries','players','buy','steps'].map(k => ({ values: { ...limits.values, [k]: 0 } }))])
    await assert.rejects(plan(leader, { ...intent, limits: { ...limits, ...x } }))
  const p = await plan(leader, intent)
  assert.equal(p.effectiveAfter, 180)
  assert.equal(messages.at(-1)!.payload, selector(7, 'Governance.UpdateLimits').header + body)
  const accepted = { ...current, version: 4, start: 180, scheduled: 125, values: limits.values }
  assert(matchesLimit(limits, key(77), accepted))
  assert(!matchesLimit(limits, key(78), accepted))
  w.limits.next = accepted
  await assert.rejects(plan(leader, intent))
  w.limits.next = null
  const g = w.governance!
  g.stage = 2
  g.offices.pop()
  await assert.rejects(plan(leader, intent))
  const proposed: Intent = { action: 'proposeLimits', limits }
  await assert.rejects(plan(leader, proposed))
  await plan(pin.root.charter.committee[0], proposed)
  assert.equal(messages.at(-1)!.payload, selector(7,'Governance.Propose').header +
    encode('(u8,H256,u64)',[4,subject(limits),0]))
  g.stage = 3
  reads['Governance.Voter'] = [voter, 2, 100, 400]
  await plan(voter, { ...proposed, token: '7', version: '2' })
  assert(messages.at(-1)!.payload.endsWith(encode('u64', 7)))
  await assert.rejects(plan(voter, { ...proposed, token: '7', version: '1' }))
})
