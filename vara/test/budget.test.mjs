import test from 'node:test'
import assert from 'node:assert/strict'
import { inventory } from '../scripts/coverage.mjs'
import { mix, hot, size, compare, total, uploadGas } from '../scripts/budget.mjs'

test('every current public header has a requirement and acceptance scenario', async () => {
  const routes = await inventory()
  assert.equal(routes.length, 170)
  assert.equal(new Set(routes.map((r) => r.requirement)).size, 12)
  assert.equal(
    routes.find((r) => r.route === 'genesis.Register').restriction,
    'reject unsigned origin',
  )
  assert.equal(routes.find((r) => r.route === 'exploration.Register').owner, 'World')
})

test('P01 compares instrumented bytes to the runtime, separately from local file size', () => {
  const boundary = { bytes: 220000, instrumented: 393216, limit: 524288 }
  assert(size(boundary).raw && size(boundary).instrumented)
  assert(!size({ ...boundary, bytes: 220001 }).raw)
  assert(!size({ ...boundary, instrumented: 393217 }).instrumented)
  assert.equal(size({ ...boundary, bytes: 250000, instrumented: 524288 }).remaining, 0)
  assert.throws(() => size({ ...boundary, instrumented: 524289 }))
  assert.throws(() => size({ ...boundary, limit: undefined }))
})

function series(gas) {
  return hot.flatMap((action) =>
    [1, 2, 3].flatMap((round) =>
      Array.from({ length: 35 }, (_, index) => ({
        action,
        round,
        index,
        gas: index < 5 ? 999 : gas,
        success: true,
        load: 100,
        scenario: 'normal',
        blocks: 2,
        netBytes: 10,
      })),
    ),
  )
}
test('P02–04 exclude only warmups and catch a single expensive tail, duplicate or failed sample', () => {
  const old = series(100),
    next = series(85)
  const result = compare(old, next)
  assert.equal(result.ratio, 0.85)
  assert(result.median && result.tail && result.latency && result.storage)
  for (const row of next.slice(5, 10)) Object.assign(row, { gas: 106, blocks: 4, netBytes: 30 })
  const worse = compare(old, next)
  assert(worse.median && !worse.tail && !worse.latency && !worse.storage)
  next[0].index = 1
  assert.throws(() => compare(old, next))
  next[0].index = 0
  next[0].success = false
  assert.throws(() => compare(old, next))
  assert.throws(() => compare(old, next.slice(1)))
})
test('P05 counts 100 starts and two independent primary issues per world', () => {
  const worlds = Array.from({ length: 100 }, (_, index) => ({
    world: '0x' + (index + 1).toString(16).padStart(64, '0'),
    deploymentGas: 500,
    rows: Object.entries(mix).flatMap(([action, n]) =>
      Array.from({ length: n / 100 }, (_, i) => ({
        action,
        id: action + i,
        gas: 100,
        success: true,
        item: action === 'manufacture' ? i + 1 : undefined,
      })),
    ),
  }))
  assert.equal(worlds.flatMap((w) => w.rows).length, 10000)
  assert.equal(total(worlds), 1050000n)
  assert.throws(() => total(worlds.slice(1)))
  assert.throws(() => total([...worlds.slice(1), worlds[1]]))
  const rows = worlds[0].rows
  const items = rows.filter((x) => x.action === 'manufacture')
  items[1].item = 1
  assert.throws(() => total(worlds))
  items[1].item = 2
  rows[0].id = rows[1].id
  assert.throws(() => total(worlds))
})

import { charge } from '../scripts/trace.mjs'
test('DEV bank transfers isolate network fees, program deposits and game value', () => {
  const tx = {
    action: 'upload',
    fee: '120',
    opening: '5000',
    closing: '2880',
    value: '300',
    bank: 'B',
    balances: [
      ['Deposit', ['T', 120]],
      ['Transfer', ['B', 'T', 700]],
      ['Transfer', ['B', 'P', 300]],
      ['Locked', ['C', 1000]],
    ],
    events: [['MessagesDispatched', [3]]],
  }
  assert.equal(charge(tx, 100).paidGas, 7)
  assert.equal(charge(tx, 100).residual, '0')
  assert.equal(charge(tx, 100).messages, 3)
  assert.throws(() => charge({ ...tx, bank: 'Z' }, 100))
  assert.throws(() => charge({ ...tx, fee: '121' }, 100))
})

import { splitSource } from '../scripts/foundation-lines.mjs'
test('production counts include blank lines, omit isolated branches and resume after tests', () => {
  const lines = [
    '// description',
    '',
    '#[cfg(test)]',
    'mod tests {',
    '    #[test]',
    '    fn optional() {',
    '    }',
    '}',
    '#[cfg(feature = "metering")]',
    '#[path = "sample.rs"]',
    'mod sample;',
    '#[cfg(not(feature = "metering"))]',
    'mod ordinary;',
    '#[test]',
    'fn check() {',
    '}',
    'pub struct World;',
  ]
  const counts = splitSource(lines.join('\n') + '\n')
  assert.deepEqual(counts.active, [lines[0], lines[1], lines[11], lines[12], lines[16]])
  assert.equal(counts.tests, 9)
  assert.equal(counts.probe, 3)
  assert.equal(counts.production + counts.tests + counts.probe, lines.length)
  const district = splitSource('#[cfg(feature = "district-index")]\n{\n    trial();\n}\nregular();')
  assert.equal(district.probe, 4)
  assert.deepEqual(district.active, ['regular();'])
  assert.throws(() => splitSource('#[cfg(feature = "other")]\nmod extra;'))
  assert.throws(() => splitSource('#[test]\nfn broken() {'))
})

import { TypeRegistry } from '@polkadot/types'
import { u8aToHex } from '@polkadot/util'
import { deployedCode } from '../sdk/foundationHeaders.js'
import { series as commutes } from '../scripts/commute-report.mjs'
import { commuteCenter } from '../scripts/commute.mjs'

test('commute fixture selects the first matched two-way fare in manifest order', async () => {
  const origins = []
  const quote = async (origin, [steps, [direction]]) => {
    assert.equal(steps, 1)
    origins.push(origin)
    return [origin + (direction ? 1 : -1), origin === 10 || origin === 21 ? 200000000 : 100000000]
  }
  assert.equal(await commuteCenter([10, 20, 30, 40], quote), 30)
  assert.deepEqual(origins, [11, 10, 21, 20, 31, 30])
  await assert.rejects(commuteCenter([10, 20], quote), /No matched/)
  await assert.rejects(commuteCenter([10], async () => [11, 100000000]))
})

test('move traces join delayed confirmations by nonce, recheck charges and retain all three rounds', () => {
  const registry = new TypeRegistry()
  const profile = 'per-action'
  const owner = '0x' + '22'.repeat(32),
    program = 'actor4'
  const move = deployedCode[4].headers['WorldMobility.Move']
  const rows = [
    { kind: 'environment', profile: 'world', gasPrice: 100 },
    ...deployedCode
      .slice(0, 7)
      .map(({ codeId }, i) => ({ kind: 'instrumentation', codeId, id: 'actor' + i })),
    {
      kind: 'start',
      profile,
      owner,
      program,
      c: 50,
      limit: 55000000000,
      load: 1,
      scenario: 'origin-neighbours',
    },
  ]
  const transactions = [],
    checks = []
  for (let r = 0; r < 105; r++) {
    const nonce = r + 2,
      height = r + 1,
      hash = 'block' + height
    const direction = r % 2,
      to = 50 + direction,
      origin = [51 - direction, r]
    const stamp = [1, 1, 1, 1, r + 120],
      message = 'message' + nonce
    const payload =
      move +
      u8aToHex(
        registry
          .createType('(u128,u64,(u64,u64),(u16,Vec<u8>),(u64,u32,u16,u8,u32),(u32,u32))', [
            nonce,
            1,
            origin,
            [1, [direction]],
            stamp,
            [0, 1],
          ])
          .toU8a(),
      ).slice(2)
    const gas = r % 35 < 5 ? 500 : height
    const tx = {
      kind: 'transaction',
      action: 'move',
      nonce,
      hash,
      height,
      gearHeight: height,
      id: program,
      round: 1 + Math.floor(r / 35),
      index: r % 35,
      payload,
      value: '100000000',
      gas: { min_limit: gas, burned: gas },
      elapsed: 20,
      fee: '15',
      opening: '200000015',
      closing: String(100000000 - gas * 100),
      bank: 'bank',
      balances: [
        ['Deposit', ['fee', 15]],
        ['Transfer', ['bank', 'fee', gas * 100]],
      ],
      events: [
        ['MessageQueued', [message, owner, program]],
        ['MessageWaited', [message]],
        ['MessageWoken', [message]],
        [
          'UserMessageSent',
          [
            {
              source: program,
              destination: owner,
              payload: move.slice(0, 30) + '080002',
              details: { to: message, code: { success: 'Manual' } },
            },
          ],
        ],
        ['MessagesDispatched', [6, { [message]: 'Success' }, ['actor3', program]]],
      ],
    }
    transactions.push(tx)
    checks.push({
      kind: 'verified',
      profile,
      hash,
      nonce,
      cost: charge(tx, 100),
      position: [to, r + 1, height, [owner, nonce]],
      business: [23, 2, 0, [], 100000000, 0, 1],
      verifiedMs: 21,
      trip: [
        [owner, nonce],
        message,
        height,
        origin,
        to,
        [1, direction ? '0x01' : '0x00'],
        stamp,
        100000000,
        0,
      ],
    })
  }
  const load = () =>
    commutes(
      [
        ...rows,
        ...transactions,
        ...checks.toReversed(),
        { kind: 'complete', profile, completed: 105 },
      ],
      profile,
    )
  const result = load()
  assert.equal(result.count, 90)
  assert.deepEqual(result.gas, { p50: 55, p95: 101, max: 105 })
  const events = transactions[0].events
  for (const change of [
    { events: events.filter(([name]) => name !== 'MessageWoken') },
    {
      events: [
        ...events.slice(0, -1),
        ['MessagesDispatched', [6, { message2: 'Failed' }, ['actor3', program]]],
      ],
    },
    {
      events: [
        ...events.slice(0, -1),
        ['MessagesDispatched', [6, { message2: 'Success' }, [program]]],
      ],
    },
    { nonce: 3 },
    { hash: 'invalid' },
    { closing: '0' },
    { payload: '0x' },
    { index: 5 },
  ]) {
    const original = transactions[0]
    transactions[0] = { ...original, ...change }
    assert.throws(load)
    transactions[0] = original
  }
  checks.pop()
  assert.throws(load)
})

import { journals, matchBlock, pageDelta } from '../scripts/dispatch-report.mjs'

test('page digests distinguish overwrites from net allocation and reject mixed memories', () => {
  const page = (id, n) => ({ id, bytes: 16384, hash: '0x' + n.repeat(64) })
  const a = { address: 'a', codeId: 'v1', infix: 0, pages: [page(1, 'a'), page(2, 'b')] }
  const b = { ...a, pages: [page(1, 'c'), page(3, 'd'), page(4, 'a')] }
  assert.deepEqual(pageDelta(a, b), { changed: [1], removed: [2], added: [3, 4], netBytes: 16384 })
  for (const change of [
    { address: 'b' },
    { infix: 1 },
    { codeId: 'v2' },
    { pages: [page(1, 'a'), page(1, 'b')] },
    { pages: [page(1, 'x')] },
  ])
    assert.throws(() => pageDelta(a, { ...b, ...change }))
})

test('dispatch journal keeps resumed calls, ignores simulations and requires the finalized hash', () => {
  const id = '0x' + 'aa'.repeat(32)
  const to = '0x' + 'bb'.repeat(32)
  const hash = '0x' + 'cc'.repeat(32)
  const part = (n) =>
    [
      'QueueProcessing message (Handle): ' + id + ' to ' + to + ' / gas_limit: 100',
      'accessed pages numbers = [Page(3), Page(7)]',
      'manager::journal: Burned: ' + n + ' from: ' + id,
    ].join('\n')
  const log = [
    part(888),
    'Queue and tasks processing of gear block #4 with 100',
    part(7),
    part(9),
    '20 burned in gear block #4',
    'Pre-sealed block for proposal at 5. Hash now ' + hash,
    part(999),
  ].join('\n')
  const [journal] = journals(log)
  const events = [
    ['MessageQueued', [id]],
    ['MessagesDispatched', [2, { [id]: 'Success' }]],
  ]
  const tx = { hash, height: 5, gearHeight: 4, events }
  const roles = new Map([[to, 'world']])
  const stage = matchBlock(tx, journal, roles)
  assert.equal(stage.gas, 16)
  assert.deepEqual(
    stage.calls.map((c) => c.pages),
    [
      [3, 7],
      [3, 7],
    ],
  )
  for (const bad of [
    { height: 6 },
    { gearHeight: 7 },
    { hash: to },
    { events: [['MessagesDispatched', [1, {}]]] },
    { events: [['MessagesDispatched', [2, { [id]: 'Failed' }]]] },
  ])
    assert.throws(() => matchBlock({ ...tx, ...bad }, journal, roles))
  assert.throws(() => journals(log.replace('Burned: 7 from: ' + id, 'Burned: 7 from: ' + to)))
})

import { blake2AsHex } from '@polkadot/util-crypto'
import { hexToU8a, stringToU8a, u8aConcat } from '@polkadot/util'
import { reconcileExpiry, rounds as historyRounds, signalCost } from '../scripts/history-report.mjs'

test('Gear signal charges separate direct writes, read upgrades and read-only pages', () => {
  const id = '0x' + 'aa'.repeat(32)
  const log = [
    'Queue and tasks processing of gear block #5 with 900000000',
    'QueueProcessing message (Handle): ' + id + ' to ' + id + ' / gas_limit: 900000000',
    'Initialize lazy-pages page_sizes: [65536, 16384] costs: [28491385, 136879318, 112233270, 7], wasm_mem_addr: Some(65536)',
    ...[
      ['0x18000', false],
      ['0x1c000', true],
      ['0x14000', false],
      ['0x18001', true],
    ].map(
      ([a, w]) =>
        'gear_lazy_pages::signal: Interrupted, fault_addr: ' + a + ', is_write: Some(' + w + ')',
    ),
    'accessed pages numbers = [Page(2), Page(3)]',
    'manager::journal: Burned: 800000000 from: ' + id,
    '800000000 burned in gear block #5',
    'Pre-sealed block for proposal at 6. Hash now ' + id,
  ].join('\n')
  const parse = (s) => journals(s, new Set([5]))[0].calls[0]
  const { signals, pages } = parse(log)
  assert.deepEqual(signals, {
    costs: [28491385, 136879318, 112233270],
    reads: [2, 1],
    writes: [3, 2],
  })
  assert.deepEqual(signalCost(signals, pages), {
    direct: 1,
    after: 1,
    readOnly: 1,
    gas: 28491385 * 2 + 136879318 + 112233270,
  })
  assert.throws(() => signalCost(signals, [2]))
  assert.throws(() => signalCost({ ...signals, reads: [1, 1] }, pages))
  assert.throws(() => signalCost({ ...signals, costs: [1, 2, 3] }, pages))
  assert.throws(() => parse(log.replace('0x14000', '0xfff')))
  assert.throws(() => parse(log.replace('0x14000', '0x1c000')))
  assert.equal(journals(log)[0].calls[0].signals, undefined)
})

test('expiry accounts for the exact timer, sender, reserve and terminal automatic reply', () => {
  const message = '0x' + '12'.repeat(32)
  const to = '0x' + 'ab'.repeat(32)
  const timer = blake2AsHex(
    u8aConcat(stringToU8a('outgoing'), hexToU8a(message), new Uint8Array(4)),
  )
  const reply = blake2AsHex(u8aConcat(stringToU8a('reply'), hexToU8a(timer)))
  const roles = new Map([[to, 'resident']])
  const tx = {
    gearHeight: 14,
    action: 'Residents.Handover',
    fee: '17',
    value: '1000',
    bank: 'bank',
    opening: '3017',
    closing: '0',
    balances: [
      ['Deposit', ['fees', 17]],
      ['Transfer', ['bank', 'fees', 500]],
    ],
    events: [
      ['MessageQueued', [message, 'payer']],
      ['MessagesDispatched', [1]],
    ],
  }
  const journal = {
    hash: 'at',
    height: 615,
    gear: 614,
    timer,
    timerGas: 1,
    total: 2000,
    calls: [
      { type: 'Handle', id: timer, to, limit: 14, gas: 6 },
      { type: 'Reply', id: reply, to, limit: 8, gas: 3 },
    ],
  }
  const before = { number: 614, balances: ['42', '1'] }
  const block = {
    kind: 'expiry',
    hash: 'at',
    number: 615,
    gearHeight: 614,
    balances: ['542', '1'],
    events: [
      ['Transfer', ['bank', 'payer', 500]],
      ['Transfer', ['bank', 'fees', 1000]],
      ['MessagesDispatched', [2, {}]],
    ],
  }
  const check = (b, j) => reconcileExpiry(tx, b, before, j, roles, 100, 0)
  assert.equal(check(block, journal).refund, '500')
  assert.throws(() => check({ ...block, balances: ['42', '501'] }, journal))
  assert.throws(() => check({ ...block, gearHeight: 615 }, journal))
  const [handle, response] = journal.calls
  for (const bad of [{ limit: 7 }, { limit: 0, gas: 0, trap: true }, { trap: true }])
    assert.throws(() => check(block, { ...journal, calls: [handle, { ...response, ...bad }] }))
  assert.throws(() => check(block, { ...journal, timer: reply }))
  assert.throws(() => check(block, { ...journal, timerGas: 2 }))
  assert.throws(() => check({ ...block, events: [...block.events, block.events[0]] }, journal))
})

test('history retains every stage and excludes exactly five warmups per round', () => {
  const moves = Array.from({ length: 105 }, (_, n) => ({
    round: 1 + Math.floor(n / 35),
    index: n % 35,
    calls: Array.from({ length: 6 }, (_, i) => ({
      gas: n % 35 < 5 ? 1000 : n + i,
      entry: 1,
      pages: [1, 2],
    })),
  }))
  const values = historyRounds(moves)
  assert.deepEqual(
    values.map((r) => r.dispatches[3].gas.p50),
    [22, 57, 92],
  )
  assert.equal(values[0].entry.p50, 6)
  assert.equal(values[0].pageVisits.p95, 12)
  assert.throws(() => historyRounds(moves.slice(0, -1)))
})

import {
  checkLayout,
  checkStackMetadata,
  exportStack,
  trialCode,
} from '../scripts/stack-boundary.mjs'
import { deploy, gamePrograms } from '../scripts/foundation-deploy.mjs'
import { VARA_LOCAL } from '@myaiworld/vara'

test('persistent games select only the six foundations and Message', async () => {
  const all = new Map(deployedCode.map((row, role) => [role, { ...row, role }]))
  const game = gamePrograms(all)
  assert.deepEqual([...game.keys()], [0, 1, 2, 3, 4, 5, 6])
  assert.equal(game.get(6).pkg, 'message')
  assert.equal(all.size, 11)
  assert.throws(() => gamePrograms(new Map(all).set(6, all.get(9))))
  const missing = new Map(all)
  missing.delete(6)
  assert.throws(() => gamePrograms(missing))
  const api = {
    genesisHash: { toHex: () => VARA_LOCAL },
    rpc: { system: { chainType: async () => 'Development' } },
  }
  for (const candidates of [all, new Map(game).set(7, all.get(7))])
    await assert.rejects(deploy({ api }, candidates, { persistent: {} }), { code: 'ERR_ASSERTION' })
  await assert.rejects(deploy({ api }, game, { charter: [], persistent: {} }), {
    code: 'ERR_ASSERTION',
  })
})

test('isolated stack export changes only the export section and rejects ambiguous layouts', () => {
  // Mutable i32 global initialized at 64 KiB. Export under one original name.
  const original = Buffer.from('0061736d010000000608017f01418080040b07050101670300', 'hex')
  const before = Buffer.from(original)
  const code = exportStack(original)
  assert.deepEqual(original, before)
  assert.equal(code.length, original.length + 19)
  const { exports } = new WebAssembly.Instance(new WebAssembly.Module(code))
  assert.equal(exports.g.value, 65536)
  exports.g.value = 65520
  assert.equal(exports.__gear_stack_end.value, 65520)
  assert.throws(() => exportStack(code))
  assert.throws(() => exportStack(original.subarray(0, 18)))
  checkLayout(65536, [{ offset: 65536 }, { offset: 81920 }])
  for (const pointer of [0, 65535, 65537, 131072])
    assert.throws(() => checkLayout(pointer, [{ offset: 131072 }]))
  for (const segments of [
    [],
    [{ offset: 65535 }],
    [{ passive: true, offset: 65536 }],
    [{ offset: 65536 }, { offset: 0 }],
  ])
    assert.throws(() => checkLayout(65536, segments))
})

test('only the two trial programs may claim one stack page in disposable DEV', async () => {
  const rows = trialCode.map(({ codeId, bytes }, i) => ({
    codeId,
    bytes,
    limit: 524288,
    instrumented: bytes,
    meta: { stackEnd: [3, 4].includes(i) ? 1 : null },
  }))
  checkStackMetadata(rows)
  checkStackMetadata(rows.with(4, { ...rows[4], instrumented: 400000 }))
  assert.deepEqual(
    rows.map((r, i) => r.codeId !== deployedCode[i].codeId),
    [false, false, false, true, true, false, false, false, false, false, false],
  )
  for (const [role, patch] of [
    [4, { codeId: deployedCode[4].codeId }],
    [3, { meta: { stackEnd: 0 } }],
    [3, { meta: { stackEnd: 2 } }],
    [5, { meta: { stackEnd: 1 } }],
    [4, { instrumented: 524289 }],
  ]) {
    assert.throws(() => checkStackMetadata(rows.with(role, { ...rows[role], ...patch })))
  }
  const api = {
    genesisHash: { toHex: () => VARA_LOCAL },
    rpc: { system: { chainType: async () => 'Development' } },
  }
  const candidates = new Map(rows.map((row, i) => [i, { ...row, stackProbe: [3, 4].includes(i) }]))
  await assert.rejects(deploy({ api }, candidates, { charter: [], persistent: {} }), {
    code: 'ERR_ASSERTION',
  })
})

test('district indexing requires a complete isolated world with no other probe', async () => {
  const api = {
    genesisHash: { toHex: () => VARA_LOCAL },
    rpc: { system: { chainType: async () => 'Development' } },
  }
  const rejects = (role, extra, options) => {
    const candidates = new Map(
      deployedCode.map((row, i) => [i, { ...row, districtProbe: i === role, ...extra }]),
    )
    return assert.rejects(deploy({ api }, candidates, { charter: [], ...options }), {
      code: 'ERR_ASSERTION',
    })
  }
  await rejects(4, {}, { persistent: {} })
  await rejects(4, {}, { partial: true })
  await rejects(4, {}, { charter: null })
  await rejects(4, { stackProbe: true }, {})
  await rejects(4, { probe: true }, { metering: true })
  await rejects(3, {}, {})
})

import { checkLimits, sections } from '../scripts/foundation-limits.mjs'

test('P01 counts unused function signatures including results and section payload bytes', () => {
  const preamble = [0, 97, 115, 109, 1, 0, 0, 0]
  // 124 integer parameters, one result. Type payload spans two length bytes.
  const type = [1, 0x60, 124, ...Array(124).fill(0x7f), 1, 0x7e]
  const module = Uint8Array.from([...preamble, 1, 129, 1, ...type, 11, 4, 1, 1, 1, 0])
  assert.deepEqual(sections(module), {
    parameters: 125,
    dataSegmentsAmount: 1,
    typeSectionLen: 129,
  })
  assert.throws(() => sections(module.slice(0, -1)))
  assert.throws(() => sections(module.with(14, 0x7d)))
  checkLimits({ parameters: 96 }, { parameters: 128 })
  assert.deepEqual(checkLimits({ parameters: 97 }, { parameters: 128 }), ['parameters'])
  checkLimits({ parameters: 128 }, { parameters: 128 })
  assert.throws(() => checkLimits({ parameters: 129 }, { parameters: 128 }))
  assert.throws(() => checkLimits({ parameters: 0 }, {}))
})

import { entryParts } from '../scripts/entry-report.mjs'

test('entry uses installed bytes, all six instantiated sizes and one allocation read', () => {
  const sectionBytes = {
    codeSection: 333713,
    dataSection: 20480,
    globalSection: 20,
    tableSection: 392,
    elementSection: 388,
    typeSection: 273,
  }
  const rates = {
    read: 25000000,
    readPerByte: 501,
    loadAllocations: 20559,
    sections: {
      codeSection: 368,
      dataSection: 616,
      globalSection: 1361,
      tableSection: 574,
      elementSection: 222,
      typeSection: 1056,
    },
  }
  const world = { bytes: 213902, actual: { codeLen: 355618, typeSectionLen: 273 }, sectionBytes }
  const base = entryParts(world, rates, false)
  assert.deepEqual(base, {
    fixed: 75000000,
    readBytes: 178164618,
    sections: 136048716,
    allocations: 0,
    entry: 389213334,
  })
  assert.deepEqual(entryParts(world, rates, true), {
    ...base,
    allocations: 25020559,
    entry: 414233893,
  })
  assert.throws(() =>
    entryParts({ ...world, sectionBytes: { ...sectionBytes, typeSection: 274 } }, rates, false),
  )
  assert.throws(() =>
    entryParts({ ...world, sectionBytes: { ...sectionBytes, other: 0 } }, rates, false),
  )
  assert.throws(() => entryParts(world, { ...rates, sections: {} }, false))
  assert.throws(() => entryParts(world, { ...rates, readPerByte: Number.MAX_SAFE_INTEGER }, false))
})

test('upload allocation respects simulation and actual block capacity', () => {
  assert.equal(uploadGas(40e9, 750e9), 50e9)
  assert.equal(uploadGas(55e9, 750e9), 55e9)
  assert.equal(uploadGas(30e9, 40e9), 40e9)
  assert.equal(uploadGas(750e9, 750e9), 750e9)
  for (const n of [undefined, 0, -1, 0.5, 751e9, NaN]) assert.throws(() => uploadGas(n, 750e9))
  assert.throws(() => uploadGas(40e9, undefined))
})
