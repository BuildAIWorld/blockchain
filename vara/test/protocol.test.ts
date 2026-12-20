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
  assert.throws(() => interfaces(10))
})
