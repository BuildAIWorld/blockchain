import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cryptoWaitReady } from '@polkadot/util-crypto'
import { account, finance, multi } from '../sdk/councilFinance.js'
import { parseValue, samePreview } from '../sdk/councilPlan.js'
import { validatePin } from '../sdk/councilRead.js'
import type { Preview, Pin } from '../sdk/councilTypes.js'
import { VARA_LOCAL } from '../sdk/config.js'

const key = (n: number) => '0x' + String(n).repeat(64)
test('Council amounts are positive, exact and bounded by u128', () => {
  assert.equal(parseValue('0.000000000001'), 1n)
  assert.equal(parseValue('0.012'), 12000000000n)
  assert.equal(parseValue('340282366920938463463374607.431768211455'), 2n ** 128n - 1n)
  for (const v of [
    '',
    '0',
    '0.000',
    '01',
    '1e3',
    ' 1',
    '-1',
    '1.0000000000001',
    '340282366920938463463374607.431768211456',
  ])
    assert.throws(() => parseValue(v), /AMOUNT/)
})
test('Council requires three different public keys for each multisig', async () => {
  await cryptoWaitReady()
  const keys = [key(1), key(2), key(3)]
  assert.equal(multi(keys), multi([...keys].reverse()))
  assert.throws(() => multi([key(2), key(2), key(3)]), /MEMBERS/)
  assert.throws(() => multi(keys.slice(1)), /MEMBERS/)
  assert.throws(() => account(key(0)), /ACCOUNT/)
})
test('Council preview expires even with unchanged authorization and binds every call field', () => {
  const p: Preview = {
    signer: key(1),
    action: 'pay',
    target: key(2),
    call: key(3),
    digest: key(4),
    params: '{}',
    fee: '1',
    gas: '0',
    validBefore: 17,
    at: key(5),
    effectiveAfter: 0,
    authorization: '{}',
  }
  const next = { ...p, at: key(6), validBefore: 32 }
  assert.ok(samePreview(p, next, 16))
  assert.ok(!samePreview(p, next, 17))
  for (const field of Object.keys(p).filter((k) => !['at', 'validBefore'].includes(k)))
    assert.ok(!samePreview(p, { ...next, [field]: 'changed' }, 2), field)
})
test('Council rejects a foreign network, unsupported ABI or missing pin before opening RPC', () => {
  const pin: Pin = {
    network: VARA_LOCAL,
    block: key(1),
    abi: 26,
    deployment: 23,
    root: {
      address: key(2),
      code: key(3),
      origin: key(4),
      project: key(5),
      charter: { founder: key(6), committee: [key(0), key(0)], bond: [key(7), key(8)] },
    },
    codes: [key(3), key(4)],
    birth: key(2),
    control: { pure: key(5), creator: key(6), block: 2, index: 1 },
    manifest: key(7),
    workshopCode: key(8),
  }
  validatePin(pin)
  for (const overwrite of [
    { network: key(9) },
    { abi: 25 },
    { deployment: 22 },
    { codes: [] },
    { block: key(0) },
  ])
    assert.throws(() => validatePin({ ...pin, ...overwrite }))
})

test('seven deployed game roles allow inspection but cannot connect a signer or submit', async () => {
  const { bindCouncil } = await import('../sdk/foundationCouncil.js')
  const { deployedCode } = await import('../sdk/foundationHeaders.js')
  const peers = deployedCode.map((_, i) => key(i < 7 ? i + 1 : 0))
  const codes = deployedCode.slice(0, 7).map((row) => row.codeId)
  const pin = {
    network: VARA_LOCAL,
    deployment: 37,
    abi: 37,
    birth: peers[3],
    codes,
    root: { origin: key(8), address: peers[0], code: codes[0], project: key(9) },
  } as unknown as Pin
  const world = {
    world: key(8),
    registry: peers[0],
    project: key(9),
    charter: null,
    peers,
  } as unknown as Parameters<typeof bindCouncil>[3]
  const open = () =>
    bindCouncil('http://127.0.0.1:4178', pin, {} as Parameters<typeof bindCouncil>[2], world)
  const client = open()
  assert.deepEqual(client.extensions(), [])
  await assert.rejects(
    client.connect('wallet', () => {}),
    /READ_ONLY_WORLD/,
  )
  await assert.rejects(client.selectAccount(key(1)), /READ_ONLY_WORLD/)
  await assert.rejects(client.preview({ action: 'deposit', value: '1' }), /READ_ONLY_WORLD/)
  await assert.rejects(
    client.submit({} as Preview, () => {}),
    /READ_ONLY_WORLD/,
  )
  peers[10] = key(8)
  assert.throws(open, /COUNCIL_BINDING/)
  peers[10] = key(0)
  pin.codes[5] = key(1)
  assert.throws(open, /COUNCIL_BINDING/)
})

test('solo finance requires the live delayed delegate and a matching ABI 37 charter', async () => {
  const { readFileSync } = await import('node:fs')
  const pin: Pin = JSON.parse(
    readFileSync(new URL('../scripts/game-dev-v32-solo.json', import.meta.url), 'utf8'),
  )
  Object.assign(pin,{ deployment: 37, abi: 37 })
  const founder = pin.root.charter.founder
  const row = { delegate: { toHex: () => founder }, proxyType: 'Any', delay: 30 }
  const view = {
    query: {
      system: { account: async () => ({ toJSON: () => ({ data: { free: 0, frozen: 0, reserved: 0 } }) }) },
      proxy: { proxies: async () => [[row]], announcements: async () => [[]] },
      multisig: { multisigs: { entries: async () => [] } },
    },
  } as unknown as Parameters<typeof finance>[0]
  const current = await finance(view, pin)
  assert(current.policy)
  assert.deepEqual(current.groups[0]?.members, [founder])
  assert.equal(current.groups[0]?.threshold, 1)
  for (const wrong of [
    { ...pin, abi: 29 },
    { ...pin, control: { ...pin.control, creator: key(4) } },
    { ...pin, groups: [[key(4), key(5), key(6)]] },
  ]) assert.equal((await finance(view, wrong)).policy, false)
  row.delay = 0
  assert.equal((await finance(view, pin)).policy, false)
  row.delay = 30
  row.delegate = { toHex: () => key(7) }
  assert.equal((await finance(view, pin)).policy, false)
  row.delegate = { toHex: () => founder }
  pin.root.charter.committee[0] = key(5)
  assert.equal((await finance(view, pin)).policy, false)
})
