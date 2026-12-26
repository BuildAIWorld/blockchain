import assert from 'node:assert/strict'
import test from 'node:test'
import {
  ledgerRole,
  programs,
  groupThreshold,
  officeName,
  motionKind,
  permissions,
  type World,
  type Pin,
} from '../sdk/publicCouncil.js'

test('public role names preserve numeric bookmarks and reject unknown roles', () => {
  const rows = programs({ codes: Array(11).fill('code') })
  assert.equal(rows[4]?.id, 'world')
  assert.equal(ledgerRole('world'), ledgerRole('4'))
  assert.equal(ledgerRole('treasury'), undefined)
  assert.equal(motionKind(999), 'unknown')
  assert.equal(officeName(999), 'unknown')
  assert.equal(groupThreshold({ members: ['a', 'b', 'c'], threshold: 2 }), '2/3')
})
test('review uses chain time and unknown motions cannot open governance actions', () => {
  const pin = { root: { charter: { committee: ['a', 'b'] } } } as Pin
  const s = {
    gear: 9,
    capabilities: { management: true },
    governance: {
      stage: 1,
      missing: [],
      offices: [],
      changes: [{ ready: 10 }],
      motions: [{ ready: 8, action: 1, until: 10 }],
    },
  } as unknown as World
  assert.equal(permissions({ s, pin }, 'guest').review.length, 1)
  s.gear = 10
  const current = permissions({ s, pin }, 'guest')
  assert.equal(current.review.length, 0)
  assert.equal(current.changes.length, 1)
  s.governance!.motions[0]!.action = 999
  assert.deepEqual(permissions({ s, pin }, 'guest').actions, [])
})
