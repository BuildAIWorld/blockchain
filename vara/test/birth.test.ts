import { test } from 'node:test'
import assert from 'node:assert/strict'
import { validBirth, encodedName, isBirthplace } from '../sdk/birth.js'
test('birth profiles preserve hex-like names and count Unicode characters', () => {
  const profile = { name: '夏'.repeat(24), model: 24, gender: 0 }
  assert.ok(validBirth(profile))
  for (const name of ['', '    ', ' a', 'a\u202e', '\u200b', 'b\n', '星'.repeat(25)])
    assert.ok(!validBirth({ ...profile, name }))
  for (const model of [0, 25, 1.5]) assert.ok(!validBirth({ ...profile, model }))
  assert.ok(!validBirth({ ...profile, gender: 3 }))
  assert.equal(encodedName('0xab'), '1030786162')
})
test('birth eligibility depends only on revealed terrain, including privately owned plains', () => {
  for (const owner of [undefined, 'another wallet']) {
    for (const elevation of [-3, -2, -1, 0, 1, 2, 3, 4]) {
      const plot = { elevation, owner }
      assert.equal(isBirthplace(plot), elevation === 1 || elevation === 2)
    }
  }
})
