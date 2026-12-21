import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  checkMandate,
  checkRegistration,
  checkSkyManifest,
  clockPolicy,
  verifyRegistration,
  type RegistryPin,
} from '../sdk/worldRegistry.js'
import { interfaces, ledger, pricing } from '../sdk/protocol.js'
import { validateModules } from '../sdk/lifecycle.js'
import type { Registry } from '../sdk/registry.js'

const id = (n: number) => '0x' + n.toString(16).padStart(64, '0')
const pin: RegistryPin = { address: id(1), code: id(2), origin: id(3), project: id(4) }
const data: Parameters<typeof checkRegistration> = [
  pin,
  id(5),
  id(3),
  id(6),
  [id(7), id(8)],
  [id(0), id(0)],
  10,
  [id(5), [id(3), id(6)], [id(7), id(8)], id(4), [id(0), id(0)], 0, 1, 10],
  [
    [id(1), 0, 1, 10],
    [id(1), 0, 1, 10],
  ],
]
test('registration binds both actors and the full directory at one height', () => {
  checkRegistration(...data)
  for (const alter of [
    (a: typeof data) => {
      a[0].origin = id(11)
    },
    (a: typeof data) => {
      a[0].code = a[4][0]!
    },
    (a: typeof data) => {
      a[7][0] = id(12)
    },
    (a: typeof data) => {
      a[7][1][0] = id(13)
    },
    (a: typeof data) => {
      a[7][1][1] = id(14)
    },
    (a: typeof data) => {
      a[7][2].reverse()
    },
    (a: typeof data) => {
      a[7][3] = id(15)
    },
    (a: typeof data) => {
      a[7][4][0] = id(16)
    },
    (a: typeof data) => {
      a[7][4][1] = id(17)
    },
    (a: typeof data) => {
      a[7][5] = 1
    },
    (a: typeof data) => {
      a[7][6] = 2
    },
    (a: typeof data) => {
      a[7][7] = 0
    },
    (a: typeof data) => {
      a[8].pop()
    },
    (a: typeof data) => {
      a[8][0]![0] = id(18)
    },
    (a: typeof data) => {
      a[8][1]![1] = 1
    },
    (a: typeof data) => {
      a[8][0]![2] = 2
    },
    (a: typeof data) => {
      a[8][1]![3] = 11
    },
  ]) {
    const changed = structuredClone(data)
    alter(changed)
    assert.throws(() => checkRegistration(...changed), /WORLD_REGISTRATION/)
  }
})
test('v13 requires a trusted registry before querying the chain', async () => {
  const reg = { deployment: 13 } as Registry
  await assert.rejects(
    verifyRegistration(reg, id(42), data[3], data[4], data[5], 10),
    /MISSING_WORLD_REGISTRY/,
  )
})

test('v13 activates only a ledger plus an issuer and retains older selectors', () => {
  const rows: Parameters<typeof validateModules>[0] = [
    [1, id(3), id(7), 13, 10, 1, 10, null, null],
    [2, id(6), id(8), 13, 4, 2, 10, null, null],
  ]
  const verify = () => validateModules(rows, id(3), id(6), data[4], 10, null, 13)
  verify()
  rows[1]![5] = 1
  assert.throws(verify)
  assert.equal(interfaces(12).calls.Buy, '0x474d0110fcf2aca9ee7c87f705000000')
  assert.notEqual(interfaces(12).calls.Buy, interfaces(13).calls.Buy)
  assert.notEqual(interfaces(12).birth.Born, interfaces(13).birth.Born)
  for (const deployment of [12, 13]) {
    const registry = { deployment } as Registry
    assert.equal(ledger(registry).Buy, interfaces(deployment).calls.Buy)
    assert.equal(pricing(registry).BirthRules, interfaces(deployment).calls.BirthRules)
  }
})

test('v16 rejects foreign world clocks, changed constants and misaligned activation', () => {
  const manifest: Parameters<typeof checkSkyManifest>[0] = [
    [id(5), id(3)],
    1,
    7,
    81920,
    [10, 1797770622001],
    [3000, 86400000, 31556926080],
    1774017960000,
    [0, 8012280000, 16103940000, 23868240000],
  ]
  checkSkyManifest(manifest, id(5), id(3), 10)
  for (const mutate of [
    (r: typeof manifest) => {
      r[0][0] = id(8)
    },
    (r: typeof manifest) => {
      r[0][1] = id(8)
    },
    (r: typeof manifest) => {
      r[1]++
    },
    (r: typeof manifest) => {
      r[2] = 5
    },
    (r: typeof manifest) => {
      r[3] = 0
    },
    (r: typeof manifest) => {
      r[4][0]++
    },
    (r: typeof manifest) => {
      r[4][1] = 0
    },
    (r: typeof manifest) => {
      r[5][0]++
    },
    (r: typeof manifest) => {
      r[5][1]++
    },
    (r: typeof manifest) => {
      r[5][2]++
    },
    (r: typeof manifest) => {
      r[6]++
    },
    (r: typeof manifest) => {
      r[7][2]++
    },
  ]) {
    const copy = structuredClone(manifest)
    mutate(copy)
    assert.throws(() => checkSkyManifest(copy, id(5), id(3), 10), /WORLD_SKY/)
  }
  const rows: Parameters<typeof validateModules>[0] = [
    [1, id(3), id(7), 16, 12, 1, 10, null, null],
    [2, id(6), id(8), 16, 4, 2, 10, null, null],
  ]
  validateModules(rows, id(3), id(6), data[4], 10, null, 16)
  assert.throws(() => validateModules(rows, id(3), id(6), data[4], 10, null, 15))
})

test('v17 requires accelerated calendar v2, v16 keeps its original rate', () => {
  const manifest: Parameters<typeof checkSkyManifest>[0] = [
    [id(5), id(3)],
    2,
    7,
    81920,
    [10, 1797770622001],
    [3000, 86400000, 31556926080],
    1774017960000,
    [0, 8012280000, 16103940000, 23868240000],
  ]
  const verify = (version: number) => checkSkyManifest(manifest, id(5), id(3), 10, version)
  assert.deepEqual(clockPolicy(17), { version: 2, blocksPerDay: 560 })
  assert.deepEqual(clockPolicy(16), { version: 1, blocksPerDay: 28800 })
  verify(17)
  assert.throws(() => verify(16), /WORLD_SKY/)
  manifest[1] = 1
  verify(16)
  assert.throws(() => verify(17), /WORLD_SKY/)
  for (const version of [15, 21]) assert.throws(() => verify(version), /UNSUPPORTED_DEPLOYMENT/)
})

test('v18 requires world time zero and never derives phase from the archived date', () => {
  const manifest: Parameters<typeof checkSkyManifest>[0] = [
    [id(5), id(3)],
    3,
    7,
    81920,
    [10, 0],
    [3000, 86400000, 31556926080],
    0,
    [0, 8012280000, 16103940000, 23868240000],
  ]
  assert.deepEqual(clockPolicy(20), clockPolicy(19))
  assert.deepEqual(clockPolicy(19), clockPolicy(18))
  const verify = (deployment = 18) => checkSkyManifest(manifest, id(5), id(3), 10, deployment)
  assert.deepEqual(clockPolicy(18), { version: 3, blocksPerDay: 560 })
  verify()
  manifest[4][1] = 1797770622001
  verify()
  assert.throws(() => verify(17), /WORLD_SKY/)
  manifest[6] = 1774017960000
  assert.throws(() => verify(), /WORLD_SKY/)
  manifest[1] = 2
  assert.throws(() => verify(), /WORLD_SKY/)
  verify(17)
})

test('default worlds reject unexpected governance, charter pins do not freeze later rotations', () => {
  const expected: NonNullable<RegistryPin['charter']> = {
    founder: id(1),
    committee: [id(2), id(3)],
    bond: [id(4), id(5)],
  }
  const actual: NonNullable<Parameters<typeof checkMandate>[1]> = [
    id(1),
    [id(2), id(3)],
    id(4),
    id(9),
    2,
    3,
    0,
    id(0),
    7,
  ]
  checkMandate(undefined, null)
  checkMandate(expected, actual)
  assert.throws(() => checkMandate(undefined, actual), /WORLD_CHARTER/)
  assert.throws(() => checkMandate(expected, null), /WORLD_CHARTER/)
  for (const pin of [
    { founder: id(9) },
    { committee: [id(3), id(2)] as [string, string] },
    { bond: [id(6), id(5)] as [string, string] },
  ]) {
    assert.throws(() => checkMandate({ ...expected, ...pin }, actual), /WORLD_CHARTER/)
  }
})

test('vacant committee is explicit, cannot receive authority or enter G2', () => {
  const charter: NonNullable<RegistryPin['charter']> = {
    founder: id(1),
    committee: [id(0), id(0)],
    bond: [id(2), id(3)],
  }
  const state: NonNullable<Parameters<typeof checkMandate>[1]> = [
    id(1),
    charter.committee,
    id(2),
    id(1),
    1,
    1,
    0,
    id(0),
    0,
  ]
  checkMandate(charter, state)
  state[5] = 2
  assert.throws(() => checkMandate(charter, state), /WORLD_CHARTER/)
  state[5] = 1
  charter.committee[0] = id(8)
  assert.throws(() => checkMandate(charter, state), /WORLD_CHARTER/)
})
