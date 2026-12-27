import assert from 'node:assert/strict'
import test from 'node:test'
import { checkMetadata } from '../scripts/foundation-abi.mjs'
import previous from '../scripts/foundation-contracts.json' with { type: 'json' }
import reviewed from '../scripts/foundation-contracts-v31.json' with { type: 'json' }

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

test('ABI 31 preserves all routes and changes only the reviewed services and programs', () => {
  const changed = new Map([
    ['Settlement', '5007349254bf2f01'],
    ['WorldExploration', 'f8b51f705c554480'],
    ['Operations', '7ba1feaa0c28e6bc'],
    ['Governance', '34499cff1abef17f'],
  ])
  assert.equal(reviewed.length, previous.length)
  for (const [role, current] of reviewed.entries()) {
    const before = previous[role]
    assert.equal(current.pkg, before.pkg)
    assert.deepEqual(current.services, before.services)
    assert.deepEqual(Object.keys(current.headers), Object.keys(before.headers))
    assert.equal(current.codeId !== before.codeId, [0, 3, 4, 5, 7].includes(role))
    for (const [name, header] of Object.entries(before.headers)) {
      const service = changed.get(name.split('.')[0])
      assert.equal(
        current.headers[name],
        service ? header.slice(0, 10) + service + header.slice(26) : header,
        name,
      )
    }
  }
})
