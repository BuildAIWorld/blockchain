import assert from 'node:assert/strict'
import test from 'node:test'
import { encodeAddress } from '@polkadot/util-crypto'
import { address as game } from '../sdk/foundationWallet.js'
import { address as node, varaIdentity } from '../sdk/publicNode.js'
import { address, permissions, type World, type Pin } from '../sdk/publicCouncil.js'
import { account, multi } from '../sdk/councilFinance.js'

const hex = '0x' + 'ab'.repeat(32)
const generic = encodeAddress(hex, 42)
const vara = encodeAddress(hex, 137)
const other = '0x' + 'cd'.repeat(32)
const zero = '0x' + '00'.repeat(32)

test('all business entries normalize AccountId32 aliases before display and comparison', () => {
  const identity = varaIdentity('test')
  for (const api of [game, address, node]) {
    for (const alias of [hex, '0x' + 'AB'.repeat(32), generic, vara, encodeAddress(hex, 0)]) {
      assert(api.isValid(alias))
      assert.equal(api.toHex(alias), hex)
      assert.equal(api.toSS58(alias), vara)
      assert.equal(identity.normalize(alias), vara)
      assert.equal(api.shorten(alias), vara.slice(0, 6) + '…' + vara.slice(-5))
      assert(api.equals(alias, generic))
      assert(!api.equals(alias, other))
    }
  }
  assert.throws(() => multi([generic, vara, other]), /MEMBERS/)
})

test('invalid encodings never compare equal, including identical invalid strings', () => {
  const corrupt = vara.slice(0, -1) + (vara.endsWith('1') ? '2' : '1')
  for (const bad of [
    '',
    corrupt,
    address.shorten(hex),
    hex.slice(2),
    hex.slice(0, -1),
    hex + 'ff',
    '0x' + 'aa'.repeat(20),
    encodeAddress(new Uint8Array(33), 42),
  ]) {
    assert(!address.isValid(bad))
    assert(!address.equals(bad, bad))
    assert(!address.equals(hex, bad))
    assert.throws(() => address.toHex(bad))
    assert.throws(() => address.toSS58(bad))
    assert.throws(() => address.shorten(bad))
  }
})

test('wallet aliases yield the same read-only offices, pending work and actions', () => {
  const pin = { root: { charter: { committee: [zero, zero] } } } as Pin
  const s = {
    gear: 3,
    capabilities: { management: true, scheduleRules: true },
    rules: {},
    governance: {
      stage: 1,
      missing: [],
      offices: [{ role: 1, holder: hex }, { role: 2, holder: hex }],
      changes: [{ from: hex, ready: 10 }],
      motions: [],
    },
    vault: { finance: hex },
    finance: {
      policy: true,
      groups: [{ proxy: 'Any', members: [hex], delegate: other }],
      announcements: [],
      approvals: [{ group: other, signers: [] }, { group: other, signers: [hex] }],
    },
  } as unknown as World
  const view = { s, pin }
  const rights = permissions(view, hex)
  assert(rights.tech && rights.lead && rights.vault && rights.finance)
  assert(rights.actions.includes('scheduleRules'))
  assert.equal(rights.changes.length, 1)
  assert.equal(rights.financialPending, 1)
  assert.deepEqual(permissions(view, vara), rights)
  assert.deepEqual(permissions(view, generic), rights)
  assert(!permissions(view, other).lead)
  assert(address.isValid(zero))
  assert.throws(() => account(address.toSS58(zero)), /ACCOUNT/)
  for (const bad of ['', 'invalid', zero, address.toSS58(zero)]) {
    const guest = permissions(view, bad)
    assert.equal(guest.reason, 'NO_ACCOUNT')
    assert.deepEqual(guest.actions, [])
    assert.deepEqual(guest.offices, [])
  }
})
