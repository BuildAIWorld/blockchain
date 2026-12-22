import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { ApiPromise } from '@polkadot/api'
import { TypeRegistry } from '@polkadot/types'
import { blake2AsHex } from '@polkadot/util-crypto'
import { hexToU8a, stringToU8a, u8aConcat } from '@polkadot/util'
import { deployedCode } from '../sdk/foundationHeaders.js'
import {
  selector,
  foundationAbi,
  validateFoundation,
  specType,
  type Spec,
  type Descriptor,
  type Snapshot,
} from '../sdk/foundation.js'
import { conditionsAt, councilAt, accountsAt } from '../sdk/foundationRead.js'
import { VARA_LOCAL } from '../sdk/config.js'
const zero = '0x' + '00'.repeat(32)
const codec = new TypeRegistry()
const api = {
  genesisHash: { toHex: () => VARA_LOCAL },
  createType: codec.createType.bind(codec),
} as unknown as ApiPromise
function fixture(n: number): Descriptor {
  const codes = deployedCode.map(({ codeId }, i) => (i < n ? codeId : zero))
  const spec: Spec = [
    VARA_LOCAL,
    blake2AsHex('nonce'),
    codes,
    blake2AsHex('project'),
    n > 7 ? [blake2AsHex('founder'), [zero, zero]] : null,
    foundationAbi(codes),
    selector(0, 'Directory.Attest').header,
    selector(1, 'Registration.Grant').header,
  ]
  const salt = blake2AsHex(
    u8aConcat(stringToU8a('MAW/World/v3'), codec.createType(specType, spec).toU8a()),
  )
  const actors = codes.map((c) =>
    c === zero
      ? zero
      : blake2AsHex(u8aConcat(stringToU8a('program_from_user'), hexToU8a(c), hexToU8a(salt))),
  )
  return [spec, salt, actors, (1 << n) - 1, (1 << n) - 1, [8, 1000]]
}
test('foundation binding checks immutable scope, code, activation and the entire address set', () => {
  for (const n of [6, 7, 8, 10]) {
    const source = fixture(n)
    const pin = { registry: source[2][0]!, world: source[1] }
    validateFoundation(api, pin, source)
    for (const alter of [
      (x: Descriptor) => (x[0][2][1] = zero),
      (x: Descriptor) => (x[0][3] = x[2][1]!),
      (x: Descriptor) => (x[0][5] = zero),
      (x: Descriptor) => (x[1] = zero),
      (x: Descriptor) => (x[2][2] = zero),
      (x: Descriptor) => x[3]--,
      (x: Descriptor) => x[4]--,
      (x: Descriptor) => (x[5][0] = 0),
    ]) {
      const changed = structuredClone(source)
      alter(changed)
      assert.throws(() => validateFoundation(api, pin, changed), /WORLD_BINDING/)
    }
  }
})
test('same selector receives differently routed replies from independent ledgers', () => {
  assert.equal(selector(3, 'Settlement.Money').header, selector(4, 'Settlement.Money').header)
  assert.deepEqual(
    [
      selector(3, 'Settlement.Money').service,
      selector(4, 'Settlement.Money').service,
      selector(5, 'Settlement.Money').service,
    ],
    [5, 11, 5],
  )
  assert.throws(() => selector(3, 'Stake.Lock' as never))
  assert.throws(() => selector(3, 'Program.New'))
})
test('hidden and undelivered plots cannot fabricate local conditions, and slots must agree', async () => {
  let surface: unknown = null
  let page: unknown = null
  let calls = 0
  const s = {
    encode: () => '',
    peers: fixture(7)[2],
    read: async (role: number, key: string) => {
      if (key === 'WorldSurface.SurfaceAt') return surface
      if (key === 'Estate.Page') return [page]
      if (key === 'WorldSky.SkyAt') return [18]
      if (key === 'WorldClimate.RegionalWeather') return [18, 2]
      if (key === 'WorldClimate.ProjectCover') {
        calls++
        return [18, 3]
      }
      throw Error(role + key)
    },
  } as unknown as Snapshot
  assert.equal(await councilAt(s), null)
  assert.equal((await conditionsAt(s, 1)).local, null)
  surface = [[0, 0, 0, 0], 1, 1, 1, false]
  assert.equal((await conditionsAt(s, 1)).deliveryPending, true)
  assert.equal(calls, 0)
  page = [0, 0, 2, 1, false]
  await assert.rejects(conditionsAt(s, 1), /WORLD_COVER/)
  assert.equal(calls, 1)
  surface = null
  await assert.rejects(conditionsAt(s, 1), /WORLD_UNREVEALED_STOCK/)
})
test('payment reconciliation cannot hide a discrepancy by summing across ledgers', async () => {
  const s = {
    read: async (role: number) => [10, 0, 0, role === 4 ? 10 : role === 3 ? 11 : 9, 0, 0, 0],
  } as unknown as Snapshot
  await assert.rejects(accountsAt(s), /WORLD_MONEY/)
})
