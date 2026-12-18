import { test } from 'node:test'
import assert from 'node:assert/strict'
import { openPassports } from '../sdk/passport.js'
import { VARA_MAINNET, VARA_TESTNET, VARA_LOCAL } from '../sdk/config.js'
import { amount, purchasePayload } from '../sdk/registry.js'
import { headers } from '../sdk/headers.js'

test('passport adapter refuses public networks and other continents before opening a socket', async () => {
  const player = {
    address: '',
    worldId: '1',
    network: 'vara' as const,
    genesis: VARA_LOCAL,
    expiresAt: 0,
  }
  for (const genesis of [VARA_MAINNET, VARA_TESTNET, '']) {
    await assert.rejects(openPassports({ ...player, genesis }, new WeakMap()), /DEV_ONLY/)
  }
  await assert.rejects(openPassports({ ...player, network: 'bsc' }, new WeakMap()), /DEV_ONLY/)
})
test('SCALE profile lengths count UTF-8 bytes and preserve hex-looking names', () => {
  const profile = { name: '0x4142', avatar: 3, bio: '云' }
  assert.equal(purchasePayload(1, profile), headers.Buy + '0118307834313432030ce4ba91')
  for (const bad of [-1, 0.5, 256])
    assert.throws(() => purchasePayload(0, { ...profile, avatar: bad }))
})
test('native amounts retain all twelve decimals without floating point', () => {
  assert.equal(amount(10_000_000_000_000n), '10')
  assert.equal(amount(1n), '0.000000000001')
  assert.equal(amount(999_000_000_000n), '0.999')
})

test('reconnecting a session filters by public key across wallet address formats', async (t) => {
  const { encodeAddress } = await import('@polkadot/util-crypto')
  const { varaWallet } = await import('../sdk/wallet.js')
  const owner = new Uint8Array(32).fill(1)
  const address = encodeAddress(owner, 42)
  const accounts = [
    { address: 'invalid' },
    { address: encodeAddress(new Uint8Array(32).fill(2), 42) },
    { address },
  ]
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      injectedWeb3: {
        test: { enable: async () => ({ accounts: { get: async () => accounts } }) },
      },
    },
  })
  t.after(() => {
    Reflect.deleteProperty(globalThis, 'window')
  })
  const wallet = await varaWallet.connect('test', VARA_LOCAL, encodeAddress(owner, 137))
  assert.deepEqual(wallet.accounts, [{ address }])
})
