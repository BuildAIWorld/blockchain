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

import { createGameClient } from '../sdk/foundationWallet.js'
import { createCouncilClient, councilTarget } from '../sdk/publicCouncil.js'
import { directCondition, varaNetworks } from '../sdk/networks.js'
import { checkedSigner } from '../sdk/foundationPay.js'
import { varaConfig } from '../sdk/config.js'

test('one network key resolves a build condition, never an address or another RPC', () => {
  assert.deepEqual(Object.keys(varaNetworks), ['dev', 'test', 'main'])
  assert.equal(directCondition('dev'), 'myaiworld-vara-dev')
  assert(Object.isFrozen(varaNetworks) && Object.isFrozen(varaNetworks.dev))
  for (const environment of ['dev', 'test', 'main'] as const) {
    assert.equal(
      varaNetworks[environment].genesis,
      varaConfig({ VARA_NETWORK: environment }).genesis,
    )
    if (environment !== 'dev')
      assert.throws(() => directCondition(environment), /WORLD_UNCONFIGURED/)
  }
  for (const invalid of ['', null, undefined, 'testnet', 'dev/game', 'council', {}, '__proto__'])
    assert.throws(() => directCondition(invalid), /NETWORK_UNSUPPORTED/)
})

test('ordinary imports reject raw pins, legacy globals, extra fields and undeployed networks', async () => {
  const dev = { environment: 'dev' } as const
  const extra = { ...dev, registry: '0x' + '01'.repeat(32) }
  Object.assign(globalThis, { __foundationWorld: extra, __councilRehearsal: true })
  try {
    for (const create of [createGameClient, createCouncilClient]) {
      await assert.rejects(create(dev), /WORLD_UNCONFIGURED/)
      await assert.rejects(create(extra), /NETWORK_SELECTION/)
      await assert.rejects(create({ environment: 'main' }), /WORLD_UNCONFIGURED/)
      await assert.rejects(create({ environment: 'test' }), /WORLD_UNCONFIGURED/)
    }
    assert.throws(() => councilTarget(dev), /WORLD_UNCONFIGURED/)
  } finally {
    Reflect.deleteProperty(globalThis, '__foundationWorld')
    Reflect.deleteProperty(globalThis, '__councilRehearsal')
  }
})

test('closing the session before or during wallet approval prevents reuse of the result', async () => {
  let valid = false,
    prompts = 0
  const signer = checkedSigner(
    {
      async signPayload() {
        prompts++
        valid = false
        return { id: 1, signature: '0x00' }
      },
    },
    async () => {
      if (!valid) throw Error('STALE')
    },
  )
  await assert.rejects(signer.signPayload!({} as never), /STALE/)
  assert.equal(prompts, 0)
  valid = true
  await assert.rejects(signer.signPayload!({} as never), /STALE/)
  assert.equal(prompts, 1)
})
