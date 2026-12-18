import assert from 'node:assert/strict'
import { test } from 'node:test'
import { cellIndex, coordinate, openLand } from '../sdk/land.js'
import { VARA_TESTNET, VARA_MAINNET } from '../sdk/config.js'

test('country grid indices are bijective, with no wrapped or fractional cells', () => {
  for (let i = 0; i < 357; i++) assert.equal(cellIndex(coordinate(i, 21, 17), 21, 17), i)
  assert.deepEqual(coordinate(178, 21, 17), { x: 0, z: 0 })
  for (const c of [
    { x: 11, z: 0 },
    { x: -11, z: 1 },
    { x: 0, z: 9 },
    { x: 1.5, z: 0 },
  ])
    assert.throws(() => cellIndex(c, 21, 17))
  assert.throws(() => coordinate(357, 21, 17))
})
test('no live land connection can be opened on public networks', async () => {
  for (const genesis of [VARA_MAINNET, VARA_TESTNET]) {
    const player = { network: 'vara' as const, worldId: '1', genesis, address: '', expiresAt: 0 }
    await assert.rejects(openLand(player, 'aurora', new WeakMap()), /DEV_ONLY/)
    await assert.rejects(openLand(player, 'other', new WeakMap()), /COUNTRY/)
  }
})
