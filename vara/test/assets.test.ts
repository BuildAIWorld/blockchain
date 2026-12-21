import { test } from 'node:test'
import assert from 'node:assert/strict'
import { creditIndex, reconcileSupply } from '../sdk/assets.js'

test('resource totals include escrow, installed stock and nonrecoverable loss', () => {
  const rows: Parameters<typeof reconcileSupply>[0] = [
    [0, 100, 70, 10, 8, 4, 6, 2],
    [1, 50, 32, 12, 1, 0, 3, 2],
  ]
  const catalogue: Parameters<typeof reconcileSupply>[1] = [
    [0, 'wood', 1, 'unit', 100, false],
    [1, 'ore', 1, 'unit', 50, false],
  ]
  assert.equal(reconcileSupply(rows, catalogue)[0]?.installed, 6)
  assert.throws(() => reconcileSupply(rows, Array.from(catalogue).reverse()), /REGISTRY/)
  rows[0]![5] = 0
  assert.throws(() => reconcileSupply(rows, catalogue), /UNBALANCED/)
})
test('only an immediate matching finalized bank transfer and Gear message prove delivery', () => {
  const codec = (s: unknown) => ({ toHex: () => String(s), toJSON: () => s })
  const tx = {
    section: 'balances',
    method: 'Transfer',
    data: ['bank', 'wallet', '0x2a'].map(codec),
  }
  const message = { id: 'id', source: 'world', destination: 'wallet', value: 42 }
  const event = (msg = message, expiry: number | null = null) => ({
    section: 'gear',
    method: 'UserMessageSent',
    data: [codec(msg), codec(expiry)],
  })
  const find = (events: Parameters<typeof creditIndex>[0]) =>
    creditIndex(events, 'bank', 'world', 'wallet', 42n, 'id')
  assert.equal(find([tx, event()]), 1)
  assert.equal(find([event()]), -1)
  assert.equal(find([tx, event(message, 500)]), -1)
  assert.equal(find([tx, event({ ...message, id: 'other' })]), -1)
  assert.equal(find([tx, event({ ...message, source: 'other' })]), -1)
  assert.equal(find([tx, event({ ...message, destination: 'other' })]), -1)
  assert.equal(find([tx, event({ ...message, value: 43 })]), -1)
  assert.equal(find([{ ...tx, data: ['other', 'wallet', '42'].map(codec) }, event()]), -1)
})
