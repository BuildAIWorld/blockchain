import { test } from 'node:test'
import assert from 'node:assert/strict'
import { interfaces, worldKey, objectKey, validateProtocol } from '../sdk/protocol.js'
import { VARA_LOCAL } from '../sdk/config.js'

const origin = '0x' + '11'.repeat(32)
const other = '0x' + '22'.repeat(32)
const world = worldKey(VARA_LOCAL, origin)
const unit = 10 ** 12
const capacity = 39_765_626_880
const manifest: Parameters<typeof validateProtocol>[2] = [
  [VARA_LOCAL, origin],
  6,
  [16, 256, capacity, 1, 1],
  [capacity * 16, capacity * 8],
  [1, 24],
]
const rules: Parameters<typeof validateProtocol>[3] = [
  1,
  unit / 100,
  unit,
  unit,
  unit,
  200,
  8,
  600,
  4,
  8,
]

test('world and kind separate otherwise identical object IDs and preserve uint64', () => {
  const id = objectKey(world, 'resident', 1n)
  assert.notEqual(id, objectKey(world, 'plot', 1))
  assert.notEqual(id, objectKey(worldKey(VARA_LOCAL, other), 'resident', 1))
  assert.notEqual(id, objectKey(worldKey(other, origin), 'resident', 1))
  assert.equal(objectKey(world, 'plot', 0), world + '/2/0')
  assert.equal(objectKey(world, 'resource', 0), world + '/3/0')
  assert.equal(objectKey(world, 'resident', 2n ** 64n - 1n), world + '/1/18446744073709551615')
  for (const v of [0, -1, 0.2, Number.MAX_SAFE_INTEGER + 1, 2n ** 64n]) {
    assert.throws(() => objectKey(world, 'resident', v))
  }
  assert.throws(() => objectKey(world, 'plot', 65536 + 2 ** 19 * (1 + 2 ** 20)))
  assert.throws(() => worldKey(VARA_LOCAL, '0x' + '00'.repeat(32)))
})

test('unexpected chain, world, schema, budget, coordinates or catalogue cannot be silently adopted', () => {
  const p = validateProtocol(VARA_LOCAL, origin, manifest, rules)
  assert.equal(p.world, world)
  assert.equal(p.rules.version, 1)
  assert.throws(() => validateProtocol(VARA_LOCAL, other, manifest, rules))
  assert.throws(() => validateProtocol(other, origin, manifest, rules))
  assert.throws(() =>
    validateProtocol(
      VARA_LOCAL,
      origin,
      [[VARA_LOCAL, origin], 5, manifest[2], manifest[3], manifest[4]],
      rules,
    ),
  )
  for (const section of [2, 3, 4] as const) {
    for (let i = 0; i < manifest[section].length; i++) {
      const invalid = structuredClone(manifest)
      invalid[section][i] = 0
      assert.throws(() => validateProtocol(VARA_LOCAL, origin, invalid, rules))
    }
  }
})

test('the rule version pins every economic parameter, and selecting a deployment never falls back', () => {
  for (let i = 0; i < rules.length; i++) {
    const wrong = structuredClone(rules)
    wrong[i] = 0
    assert.throws(() => validateProtocol(VARA_LOCAL, origin, manifest, wrong))
  }
  assert.equal(interfaces(8).calls.Buy, '0x474d0110c7c005c6a1632ada03000000')
  assert.equal(interfaces(8).birth.Born, '0x474d0110769ef3d16b639b6e01000000')
  assert.notEqual(interfaces(8).calls.Buy, interfaces(9).calls.Buy)
  assert.notEqual(interfaces(8).birth.Born, interfaces(9).birth.Born)
  assert.notEqual(interfaces(9).calls.Buy, interfaces(11).calls.Buy)
  assert.notEqual(interfaces(11).calls.Buy, interfaces(12).calls.Buy)
  assert.notEqual(interfaces(12).calls.Buy, interfaces(13).calls.Buy)
  assert.deepEqual(interfaces(14), interfaces(13))
  assert.throws(() => interfaces(10))
  assert.deepEqual(interfaces(15), interfaces(14))
  assert.deepEqual(interfaces(16), interfaces(15))
  assert.deepEqual(interfaces(17), interfaces(16))
  assert.deepEqual(interfaces(18), interfaces(17))
  assert.deepEqual(interfaces(19), interfaces(18))
  assert.deepEqual(interfaces(20), interfaces(19))
  assert.throws(() => interfaces(21))
  assert.deepEqual(interfaces(22), interfaces(20))
  assert.deepEqual(interfaces(23), interfaces(22))
  assert.throws(() => interfaces(24))
})

test('v14 retains v13 selectors but rejects v13 state and a modified bootstrap count', () => {
  const updated = structuredClone(manifest)
  updated[1] = 11
  assert.equal(validateProtocol(VARA_LOCAL, origin, updated, rules, 14).schema, 11)
  assert.throws(() => validateProtocol(VARA_LOCAL, origin, updated, rules, 13))
  updated[4][1] = 25
  assert.throws(() => validateProtocol(VARA_LOCAL, origin, updated, rules, 14))
  updated[4][1] = 24
  updated[1] = 10
  assert.throws(() => validateProtocol(VARA_LOCAL, origin, updated, rules, 14))
})

test('v11 does not interpret v9 state as a lifecycle-aware deployment', () => {
  const updated = structuredClone(manifest)
  updated[1] = 8
  assert.equal(validateProtocol(VARA_LOCAL, origin, updated, rules, 11).schema, 8)
  assert.throws(() => validateProtocol(VARA_LOCAL, origin, updated, rules, 9))
  assert.throws(() => validateProtocol(VARA_LOCAL, origin, manifest, rules, 11))
  assert.throws(() => validateProtocol(VARA_LOCAL, origin, updated, rules, 12))
  assert.equal(interfaces(9).calls.Buy, '0x474d01101993ee3f9466c8a503000000')
})

test('v12 separates prices, bounds durations and rejects changed genesis defaults', () => {
  const current = structuredClone(manifest)
  current[1] = 9
  const revised: typeof rules = [2, unit / 50, unit * 2, unit * 1.5, unit * 3, 100, 10, 800, 4, 8]
  const read = (r: typeof rules) => validateProtocol(VARA_LOCAL, origin, current, r, 12)
  assert.equal(read(rules).rules.version, 1)
  assert.equal(read(revised).rules.transfer, BigInt(unit * 3))
  assert.equal(read(revised).rules.birth, BigInt(unit * 1.5))
  for (const [field, value] of [
    [0, 1],
    [0, 0],
    [1, unit / 100 + 1],
    [2, unit * 11],
    [3, 1],
    [4, unit + 1],
    [5, 49],
    [6, 33],
    [7, 599],
    [8, 5],
    [9, 9],
  ] as const) {
    const invalid = structuredClone(revised)
    invalid[field] = value
    assert.throws(() => read(invalid))
  }
  assert.notEqual(interfaces(11).birth.Born, interfaces(12).birth.Born)
})

test('v15 identity and v14 catalog require distinct ledger schemas', () => {
  const updated = structuredClone(manifest)
  updated[1] = 12
  assert.equal(validateProtocol(VARA_LOCAL, origin, updated, rules, 15).schema, 12)
  assert.throws(() => validateProtocol(VARA_LOCAL, origin, updated, rules, 14))
  updated[1] = 11
  assert.throws(() => validateProtocol(VARA_LOCAL, origin, updated, rules, 15))
})

test('v19 alone accepts the new ledger and terrain pair', () => {
  const next = structuredClone(manifest)
  next[1] = 13
  next[2][4] = 2
  assert.equal(validateProtocol(VARA_LOCAL, origin, next, rules, 19).terrain, 2)
  for (const version of [16, 17, 18, 20])
    assert.throws(
      () => validateProtocol(VARA_LOCAL, origin, next, rules, version),
      /WORLD_MANIFEST/,
    )
  next[1] = 14
  assert.throws(() => validateProtocol(VARA_LOCAL, origin, next, rules, 20))
  assert.equal(validateProtocol(VARA_LOCAL, origin, next, rules, 22).terrain, 2)
  assert.throws(() => validateProtocol(VARA_LOCAL, origin, next, rules, 19))
  assert.throws(() => validateProtocol(VARA_LOCAL, origin, next, rules, 23))
  next[1] = 15
  assert.throws(() => validateProtocol(VARA_LOCAL, origin, next, rules, 23))
  for (const [version, schema] of [
    [20, 16],
    [23, 17],
  ] as const) {
    const current = structuredClone(next)
    current[1] = schema
    assert.throws(() => validateProtocol(VARA_LOCAL, origin, current, rules, version))
    current[2][4] = 3
    assert.throws(() => validateProtocol(VARA_LOCAL, origin, current, rules, version))
    current[4][0] = 2
    assert.equal(validateProtocol(VARA_LOCAL, origin, current, rules, version).terrain, 3)
  }
  assert.throws(() => validateProtocol(VARA_LOCAL, origin, next, rules, 22))
  next[1] = 12
  assert.throws(() => validateProtocol(VARA_LOCAL, origin, next, rules, 19), /WORLD_MANIFEST/)
  next[2][4] = 1
  assert.equal(validateProtocol(VARA_LOCAL, origin, next, rules, 18).terrain, 1)
  next[1] = 13
  assert.throws(() => validateProtocol(VARA_LOCAL, origin, next, rules, 19), /WORLD_MANIFEST/)
})
