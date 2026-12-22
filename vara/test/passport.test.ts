import { test } from 'node:test'
import assert from 'node:assert/strict'
import { openPassports } from '../sdk/passport.js'
import { VARA_MAINNET, VARA_TESTNET, VARA_LOCAL } from '../sdk/config.js'
import { amount, purchasePayload } from '../sdk/registry.js'
import { headers } from '../sdk/headers.js'

test('passport adapter refuses public networks and other continents before opening a socket', async () => {
  const player = {
    address: '',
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
        test: {
          enable: async () => ({
            signer: {
              signPayload: () => {
                throw Error('unexpected signature')
              },
            },
            accounts: { get: async () => accounts },
          }),
        },
        observer: { enable: async () => ({ accounts: { get: async () => accounts } }) },
      },
    },
  })
  t.after(() => {
    Reflect.deleteProperty(globalThis, 'window')
  })
  const wallet = await varaWallet.connect('test', VARA_LOCAL, encodeAddress(owner, 137))
  assert.deepEqual(wallet.accounts, [{ address }])
  await assert.rejects(varaWallet.connect('observer', VARA_LOCAL, address), /SIGNING_UNAVAILABLE/)
  await assert.rejects(varaWallet.connect('test', VARA_LOCAL), /SIGNING_UNAVAILABLE/)
})

test('the public atlas is still restricted to the local development chain', async () => {
  const { openAtlas } = await import('../sdk/atlas.js')
  for (const genesis of [VARA_MAINNET, VARA_TESTNET, '']) {
    await assert.rejects(openAtlas(genesis), /DEV_ONLY/)
  }
  await assert.rejects(openAtlas(VARA_LOCAL, ''), /INVALID_ADDRESS/)
})

test('native and compatible issuer codecs preserve the portrait and Unicode message', async () => {
  const { encodeProfile, decodeProfile, legacyIssuer, messageLimit } =
    await import('../sdk/passportCodes.js')
  const other = '0x' + 'ff'.repeat(32)
  for (const issuer of [legacyIssuer, other]) {
    for (const avatar of [0, 1, 2, 3, 4, 16, 127, 255]) {
      for (const bio of [
        '',
        '雪山🌄',
        '@maw/1/04:literal',
        '0x4142',
        '🌏'.repeat(messageLimit(issuer)),
      ]) {
        const p = { name: '星', avatar, bio }
        const wire = encodeProfile(issuer, p)
        if (issuer === legacyIssuer) assert.ok(wire.avatar <= 3)
        else assert.deepEqual(wire, p)
        assert.deepEqual(decodeProfile(issuer, wire, 1800000000000), p)
      }
    }
  }
  const legacy = { name: 'A', avatar: 3, bio: '@maw/1/10:legacy' }
  assert.deepEqual(decodeProfile(legacyIssuer, legacy, 1), legacy)
  assert.throws(() => encodeProfile(legacyIssuer, { ...legacy, avatar: 4, bio: '🌏'.repeat(151) }))
})
test('fingerprint is stable across upgrades and scoped by chain, issuer, country and serial', async () => {
  const { passportHash, legacyIssuer } = await import('../sdk/passportCodes.js')
  const hash = passportHash(VARA_LOCAL, legacyIssuer, 0, 4)
  assert.equal(hash, '0x35773e5558b627064da207ea55fba867c25d66eb3982b63493841cb5234f72c3')
  for (const value of [
    passportHash(VARA_MAINNET, legacyIssuer, 0, 4),
    passportHash(VARA_LOCAL, VARA_MAINNET, 0, 4),
    passportHash(VARA_LOCAL, legacyIssuer, 1, 4),
    passportHash(VARA_LOCAL, legacyIssuer, 0, 5),
  ])
    assert.notEqual(value, hash)
  for (const n of [0, -1, 0.1, 2 ** 32])
    assert.throws(() => passportHash(VARA_LOCAL, legacyIssuer, 0, n))
})

test('direct accounts display Vara aliases and keep each injected signer bound to its own key', async (t) => {
  const { encodeAddress } = await import('@polkadot/util-crypto')
  const { connectWallet } = await import('../sdk/wallet.js')
  const { signingAccount } = await import('../sdk/transactions.js')
  const key = '0x' + '01'.repeat(32)
  const other = '0x' + '02'.repeat(32)
  const generic = encodeAddress(key, 42)
  const vara = encodeAddress(key, 137)
  const signer = {
    signPayload: async () => {
      throw Error('unexpected transaction')
    },
  }
  type Row = { address: string; name?: string; genesisHash?: string }
  const injectedWeb3: Record<string, unknown> = {}
  Object.defineProperty(globalThis, 'window', { configurable: true, value: { injectedWeb3 } })
  t.after(() => {
    Reflect.deleteProperty(globalThis, 'window')
  })
  for (const [name, address] of [
    ['subwallet-js', generic],
    ['polkadot-js', vara],
    ['talisman', key],
  ] as const) {
    let update: (rows: Row[]) => void = () => assert.fail('no subscription')
    injectedWeb3[name] = {
      enable: async () => ({
        signer,
        accounts: {
          get: async () => [
            { address: 'invalid' },
            { address: '0x' + 'ff'.repeat(20) },
            { address: other, genesisHash: VARA_TESTNET },
            { address, name },
            { address: vara },
            { address: other },
          ],
          subscribe(notify: typeof update) {
            update = notify
            return () => {}
          },
        },
      }),
    }
    const wallet = await connectWallet(name, VARA_LOCAL, undefined, true)
    assert.deepEqual(wallet.accounts, [
      { address: vara, name },
      { address: encodeAddress(other, 137) },
    ])
    const restored = await connectWallet(name, VARA_LOCAL, generic, true)
    assert.deepEqual(restored.accounts, [{ address: vara, name }])
    const signers = new WeakMap([[restored, signer]])
    assert.equal(signingAccount(restored, signers, key).account.address, address)
    let rows: Row[] = []
    const stop = restored.subscribe!((list) => {
      rows = list
    })
    update([{ address: vara }])
    assert.deepEqual(rows, [{ address: vara }])
    assert.equal(signingAccount(restored, signers, key).account.address, vara)
    update([{ address: other }])
    assert.deepEqual(rows, [])
    assert.throws(() => signingAccount(restored, signers, key), /WALLET_MISMATCH/)
    stop()
  }
})
