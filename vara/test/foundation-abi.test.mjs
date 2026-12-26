import assert from 'node:assert/strict'
import test from 'node:test'
import { checkMetadata } from '../scripts/foundation-abi.mjs'
import reviewed from '../scripts/foundation-contracts.json' with { type: 'json' }

test('contract review binds the code, size, service order and both routes', () => {
  const builds = () => new Map(structuredClone(reviewed).entries())
  checkMetadata(builds())
  for (const corrupt of [
    (p) => (p.codeId = '0x' + '00'.repeat(32)),
    (p) => p.bytes++,
    (p) => (p.headers['Settlement.Money'] = '0x' + '00'.repeat(16)),
    (p) =>
      (p.headers['Settlement.Money'] = p.headers['Settlement.Money'].slice(0, -8) + 'ff000000'),
    (p) => delete p.headers['Settlement.Order'],
    (p) => {
      const entries = Object.entries(p.headers)
      const i = entries.findIndex(([name]) => name === 'Settlement.Money')
      entries.splice(i, 2, entries[i + 1], entries[i])
      p.headers = Object.fromEntries(entries)
    },
    (p) => (p.headers = Object.fromEntries(Object.entries(p.headers).reverse())),
  ]) {
    const changed = builds()
    corrupt(changed.get(4))
    assert.throws(() => checkMetadata(changed), /Reviewed Wasm/)
  }
})
