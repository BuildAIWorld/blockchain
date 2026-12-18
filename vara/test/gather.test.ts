import assert from 'node:assert/strict'
import { test } from 'node:test'
import { distribution, resources } from '../sdk/gather.js'

const plot = {
  x: 1,
  z: 2,
  private: true,
  discoverer: 'a',
  elevation: 1,
  round: 2,
  wood: 12,
  ore: 3,
}
const plots = new Map([[10, plot]])
const stock = resources(['land', [2, 3], [[10, 4, [2, 1], 20, '0x5000']], null], plots)
const site = stock.sites[0]!

test('stock preserves original deposits and refuses inconsistent deductions', () => {
  assert.deepEqual(stock.inventory, { wood: 2, ore: 3 })
  assert.deepEqual([site.wood, site.ore, site.version], [10, 2, 4])
  assert.deepEqual([plot.wood, plot.ore], [12, 3])
  assert.throws(() => resources(['land', [0, 0], [[10, 5, [13, 1], null, '0x0000']], null], plots))
})

test('private gathering previews include the owner share and per-resource carry', () => {
  assert.deepEqual(distribution(site, 'b', 'wood', 10), { collector: 8, proprietor: 2 })
  assert.deepEqual(distribution(site, 'b', 'wood', 1), { collector: 0, proprietor: 1 })
  assert.deepEqual(distribution(site, 'b', 'ore', 1), { collector: 1, proprietor: 0 })
  assert.deepEqual(distribution(site, 'a', 'wood', 10), { collector: 10, proprietor: 0 })
  assert.throws(() => distribution({ ...site, share: null }, 'b', 'wood', 1))
  for (const n of [0, 1.5, 3, 11]) assert.throws(() => distribution(site, 'a', 'ore', n))
  assert.throws(() => distribution(site, 'b', 'open', 10))
  assert.throws(() => distribution(site, 'a', 'open', 100))
  assert.throws(() => distribution(site, 'a', 'close', 1))
})

test('public discovery gives no exclusive collection rights', () => {
  const p = resources(['land', [0, 0], [], null], new Map([[10, { ...plot, private: false }]]))
    .sites[0]!
  assert.deepEqual(distribution(p, 'b', 'wood', 10), { collector: 10, proprietor: 0 })
  assert.throws(() => distribution(p, 'a', 'close', 0))
})
