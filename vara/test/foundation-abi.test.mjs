import assert from 'node:assert/strict'
import test from 'node:test'
import { checkMetadata } from '../scripts/foundation-abi.mjs'
import previous from '../scripts/foundation-contracts-v31.json' with { type: 'json' }
import reviewed from '../scripts/foundation-contracts-v32.json' with { type: 'json' }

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

test('ABI 32 changes only World survey and surface services', () => {
  const changed = new Map([
    ['WorldSurface', '6f330a5d2a860576'],
    ['Rounds', '089f23e9f386c3cb'],
  ])
  assert.equal(reviewed.length, previous.length)
  for (const [role, current] of reviewed.entries()) {
    const before = previous[role]
    if (role !== 4) {
      assert.deepEqual(current, before)
      continue
    }
    assert.equal(current.pkg, before.pkg)
    assert.deepEqual(current.services, before.services)
    assert.notEqual(current.codeId, before.codeId)
    const extra = Object.keys(current.headers).filter((k) => !before.headers[k])
    assert.deepEqual(extra, ['WorldSurface.Watershed', 'Rounds.Submit', 'Rounds.Witness'])
    assert.equal(current.headers['Rounds.Settle'], '0x474d0110089f23e9f386c3cb06000000')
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
