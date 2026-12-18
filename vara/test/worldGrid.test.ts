import assert from 'node:assert/strict'
import { test } from 'node:test'
import { worldPoint, worldId, openFrontier } from '../sdk/worldGrid.js'

test('genesis ids survive expansion, aliases and fractional coordinates fail', () => {
  for (let i = 0; i < 65536; i++) {
    const { x, z } = worldPoint(i)
    assert.equal(worldId(x, z), i)
  }
  for (const x of [-150000, -129, -128, 127, 128, 150000]) {
    for (const z of [-129, 0, 128]) assert.deepEqual(worldPoint(worldId(x, z)), { x, z })
  }
  assert.throws(() => worldPoint(65536 + 2 ** 19 * (1 + 2 ** 20)))
  assert.throws(() => worldId(1.25, 0))
})
test('frontier respects chain openings without wrapping the initial matrix', () => {
  const plot = { id: worldId(-128, 0), x: -128, z: 0, mask: 2 }
  assert.deepEqual(openFrontier([plot]), [{ x: -127, z: 0 }])
  assert.deepEqual(
    openFrontier([
      { ...plot, mask: 3 },
      { id: worldId(-127, 0), x: -127, z: 0, mask: 1 },
    ]),
    [{ x: -129, z: 0 }],
  )
})
