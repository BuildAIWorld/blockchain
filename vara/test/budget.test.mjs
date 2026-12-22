import test from 'node:test'
import assert from 'node:assert/strict'
import { inventory } from '../scripts/coverage.mjs'
import { mix, hot, size, compare, total } from '../scripts/budget.mjs'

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
  assert.throws(() => splitSource('#[cfg(feature = "other")]\nmod extra;'))
  assert.throws(() => splitSource('#[test]\nfn broken() {'))
})
