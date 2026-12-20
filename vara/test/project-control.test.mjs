import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Keyring } from '@polkadot/api'
import { cryptoWaitReady, createKeyMulti } from '@polkadot/util-crypto'
import { u8aToHex } from '@polkadot/util'
import {
  account,
  members,
  checkPolicy,
  payment,
  rotate,
  DELAY,
} from '../scripts/project-control.mjs'

await cryptoWaitReady()
const keyring = new Keyring({ type: 'sr25519' })
const finance = members(keyring, 'finance')
const veto = members(keyring, 'veto')
const m = account(finance)
const g = account(veto)
const row = (id, proxyType, delay) => ({
  delegate: { toHex: () => id },
  proxyType,
  delay: { toNumber: () => delay },
})

test('project groups derive disjoint 2/3 accounts and reject duplicate signers', () => {
  assert.equal(new Set([...finance, ...veto].map((key) => key.address)).size, 6)
  for (const group of [finance, veto]) {
    assert.equal(
      account(group),
      u8aToHex(
        createKeyMulti(
          group.map((k) => k.publicKey),
          2,
        ),
      ),
    )
    assert.equal(account(group), account(group.toReversed()))
    assert.throws(() => account([group[0], group[0], group[2]]))
  }
})

test('only delayed Any and immediate independent CancelProxy pass activation', () => {
  const a = row(m, 'Any', DELAY)
  const b = row(g, 'CancelProxy', 0)
  assert(DELAY > 0)
  checkPolicy([b, a], m, g)
  checkPolicy([a], m, g, true)
  for (const rows of [
    [a],
    [a, b, row('extra', 'Any', 0)],
    [row(m, 'Any', 0), b],
    [a, row(g, 'Any', 0)],
    [a, row(g, 'CancelProxy', 1)],
    [a, row(m, 'CancelProxy', 0)],
  ]) {
    assert.throws(() => checkPolicy(rows, m, g))
  }
  assert.throws(() => checkPolicy([a, b], m, m))
})

test('both rotations add the replacement before removing the old delegate in one batch', () => {
  const api = {
    tx: {
      proxy: {
        addProxy: (...args) => ['add', ...args],
        removeProxy: (...args) => ['remove', ...args],
      },
      utility: { batchAll: (calls) => calls },
    },
  }
  const control = { pure: 'same', finance: 0, veto: 0 }
  for (const [role, kind, delay] of [
    ['finance', 'Any', DELAY],
    ['veto', 'CancelProxy', 0],
  ]) {
    const { call, next } = rotate({ keyring, api }, control, role)
    assert.deepEqual(next, { ...control, [role]: 1 })
    assert.deepEqual(call, [
      ['add', account(members(keyring, role, 1)), kind, delay],
      ['remove', account(members(keyring, role, 0)), kind, delay],
    ])
  }
})

test('payment rejects fractional, zero, oversized values and invalid recipient lengths', () => {
  for (const value of ['-1', '0', '1.5', '1e9', String(2n ** 128n)]) {
    assert.throws(() => payment({}, m, value), /Positive integer/)
  }
  assert.throws(() => payment({}, '0x01', '1'), /Invalid account/)
})
