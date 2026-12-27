import { test } from 'node:test'
import { checkSolo, soloCharter } from '../scripts/contract-release.mjs'
import assert from 'node:assert/strict'
import { TypeRegistry } from '@polkadot/types'
import { Keyring } from '@polkadot/api'
import { cryptoWaitReady, createKeyMulti } from '@polkadot/util-crypto'
import { u8aToHex } from '@polkadot/util'
import {
  creationProof,
  account,
  members,
  checkPolicy,
  checkIncomingGroup,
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

// Public creation receipt from a temporary Gear 2.2.1 Development node.
test('single signer creation proof binds the finalized creator, block and extrinsic', async () => {
  const registry = new TypeRegistry()
  registry.register({ ProxyType: { _enum: ['Any', 'CancelProxy'] } })
  const creator = u8aToHex(finance[0].publicKey)
  const pure = '0x95790c8d74784240f50483d8c6981fd0b264e377b1c6ced85020335e3ad480ab'
  const event = {
    section: 'proxy',
    method: 'PureCreated',
    data: [pure, creator].map((id) => registry.createType('AccountId32', id)),
  }
  const height = registry.createType('u32', 13)
  const phase = { isApplyExtrinsic: true, asApplyExtrinsic: registry.createType('u32', 1) }
  const api = {
    tx: { proxy: { createPure: { meta: { args: [{ type: 'ProxyType' }] } } } },
    createType: registry.createType.bind(registry),
    rpc: {
      chain: {
        getFinalizedHead: async () => 13,
        getHeader: async () => ({ number: height }),
        getBlockHash: async (block) => block,
      },
    },
    at: async (block) => ({
      query: { system: { events: async () => (block === 13 ? [{ event, phase }] : []) } },
    }),
  }
  assert.deepEqual(await creationProof(api, [event], creator), {
    pure,
    creator,
    block: 13,
    index: 1,
  })
  await assert.rejects(creationProof(api, [event], g))
  phase.asApplyExtrinsic = registry.createType('u32', 2)
  await assert.rejects(creationProof(api, [event], creator), /Invalid pure account derivation/)
  phase.isApplyExtrinsic = false
  await assert.rejects(creationProof(api, [event], creator), /PureCreated not found/)
})

test('rotation requires a clean target group at the chosen finalized block', async () => {
  const state = (pending, approvals) => ({
    query: {
      proxy: {
        announcements: async (id) => {
          assert.equal(id, g)
          return [pending, 0]
        },
      },
      multisig: {
        multisigs: {
          entries: async (id) => {
            assert.equal(id, g)
            return approvals
          },
        },
      },
    },
  })
  await checkIncomingGroup(state([], []), veto)
  await assert.rejects(checkIncomingGroup(state([{ real: 'another' }], []), veto), /announcements/)
  await assert.rejects(checkIncomingGroup(state([], [{}]), veto), /unfinished/)
  await assert.rejects(checkIncomingGroup({ query: {} }, veto))
})

test('single founder requires the exact signer and the original chain and control evidence', async () => {
  await cryptoWaitReady()
  const ring = new Keyring({ type: 'sr25519', ss58Format: 137 })
  const a = ring.addFromUri('//Alice')
  const b = ring.addFromUri('//Bob')
  const charter = soloCharter(a, a.address)
  assert.throws(() => soloCharter(a, b.address))
  assert.deepEqual(charter, [u8aToHex(a.publicKey), Array(2).fill('0x' + '00'.repeat(32))])
  const first = 'first'
  const codes = ['code']
  const control = { creator: charter[0], pure: u8aToHex(b.publicKey) }
  const journal = { first, codes, charter, control, nonce: '0x' + '11'.repeat(32) }
  checkSolo(journal, first, charter, codes)
  assert.throws(() => checkSolo(journal, 'other', charter, codes))
  assert.throws(() => checkSolo(journal, first, charter, []))
  assert.throws(() => checkSolo(journal, first, soloCharter(b, b.address), codes))
  assert.throws(() => checkSolo({ ...journal, control: null }, first, charter, codes))
  const same = { creator: charter[0], pure: charter[0] }
  assert.throws(() => checkSolo({ ...journal, control: same }, first, charter, codes))
})
