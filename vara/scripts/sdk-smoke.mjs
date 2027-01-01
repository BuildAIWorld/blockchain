// Installed archive only. Read one shared DEV, without any account, signing or chain writes.
import assert from 'node:assert/strict'
import { varaConfig, VaraReader } from '@myaiworld/vara/node'
import { createGameClient } from '@myaiworld/vara/game'
import {
  address,
  createCouncilClient,
  councilTarget,
  permissions,
  prepareRuleSchedule,
} from '@myaiworld/vara/council'
import { directCondition } from '@myaiworld/vara/networks'

const config = varaConfig()
const selection = { environment: config.environment }
assert(process.execArgv.includes('--conditions=' + directCondition(config.environment)))
assert.deepEqual(process.argv.slice(2), [])
const status = await new VaraReader(config).status()
assert.equal(status.genesisHash, config.genesis)
await assert.rejects(
  new VaraReader(config, async () => {
    throw Error('UNREACHABLE')
  }).status(),
  /UNREACHABLE/,
)
const game = await createGameClient(selection)
try {
  const frame = await game.snapshot({ x: 0, z: 0, radius: 86 })
  const plots = new Set(frame.plots.map(({ id }) => id))
  const coordinates = [-85, 0, 85]
  const expected = []
  for (const z of coordinates)
    for (const x of coordinates) {
      expected.push([x, z])
      for (let j = z - 1; j <= z + 1; j++)
        for (let i = x - 1; i <= x + 1; i++)
          assert.ok(frame.plots.some((p) => p.x === i && p.z === j))
    }
  assert.equal(plots.size, frame.plots.length)
  assert.deepEqual(
    frame.centers.map((id) => {
      const { x, z } = frame.plots.find((p) => p.id === id)
      return [x, z]
    }),
    expected,
  )
  assert(
    frame.revealed >= 81 &&
      frame.plots.length > 0 &&
      frame.capabilities.travel &&
      frame.capabilities.buy,
  )
  assert.equal(frame.program, game.target.registry)
  assert.equal(game.target.genesis, status.genesisHash)
  assert.deepEqual([frame.window, frame.observation, frame.grace], [4, 4, 8])
  assert.equal(frame.cap, 400_000_000)
  assert(frame.plots.every((plot) => !('sale' in plot) && Number.isInteger(plot.until)))
  assert.equal(frame.protocol.grid, 2)
  assert.equal(frame.protocol.terrain, 8)
  assert.equal(frame.active, frame.cap)
  assert.equal(frame.centers.length, 9)
  assert.equal(frame.originPopulation.length, 9)
  assert(!('habitable' in frame))
  const choice = await game.randomBirthplace()
  assert.notEqual(await game.randomBirthplace(choice), choice)
  await game.surface(frame.at, choice)
  const surface = await game.surface(frame.at, frame.plots[0].id)
  assert.equal(surface.drift.length, 4)
  assert.ok(surface.flow.kind >= 0 && surface.flow.kind <= 6)
  const first = await game.evidence(frame.at, 1)
  if (first.closed?.[4]) {
    assert.ok(first.summary[0] === 3 && first.summary[8])
    assert.equal(first.entries.length, first.summary[4])
    assert.equal(first.last[0], first.summary[2] - 1)
  }
  globalThis.location = { origin: 'http://127.0.0.1:4178' }
  assert.deepEqual(councilTarget(selection), game.target)
  const council = await createCouncilClient(selection)
  try {
    const s = await council.snapshot(frame.at)
    assert.equal(s.hash, frame.at)
    assert.equal(s.gear, frame.block)
    assert.equal(s.count, frame.revealed)
    assert(!('wood' in frame.protocol || 'ore' in frame.protocol))
    const [origin, generated, resources, supply] = await Promise.all(
      ['world:WorldAtlas.Origin', 'world:GeographyView.Generated', 'land:Estate.Resources', 'land:Estate.Supply']
        .map((id) => council.inspect(s.hash, id, {})),
    )
    assert.deepEqual(origin, [8, 6])
    assert.deepEqual(generated, [String(frame.generated.wood), String(frame.generated.ore)])
    assert.equal(resources.length, 2)
    assert.equal(supply.length, 2)
    for (const i of [0, 1]) {
      assert.equal(resources[i].length, 5)
      assert.equal(resources[i][0], i)
      assert.equal(supply[i].length, 7)
      const [id, confirmed, ...balances] = supply[i]
      assert.equal(id, i)
      assert.equal(confirmed, generated[i])
      assert.equal(balances.reduce((sum, v) => sum + BigInt(v), 0n), BigInt(confirmed))
      if (plots.size === frame.revealed)
        assert.equal(frame.plots.reduce((sum, p) => sum + p.initial[i], 0), Number(confirmed))
    }
    console.log('Terrain and generated stock', origin, generated)
    assert.equal(s.rules.version, frame.protocol.rules.version)
    const comparison = await council.ruleComparison(s.hash, s.rules.version)
    assert.equal(comparison.at, s.hash)
    assert.equal(comparison.gear, s.gear)
    assert.equal(comparison.state, 'active')
    assert.equal(comparison.target.digest, s.rules.digest)
    assert.equal(comparison.target.prices[1], s.rules.buy)
    assert.deepEqual(comparison.actualSpeech, s.rules.actualSpeech ?? null)
    assert.equal(comparison.ledgers.length, 3)
    console.log('Rule comparison', comparison.version, comparison.state, comparison.changes)
    await assert.rejects(council.ruleComparison('', 1), /COUNCIL_BINDING/)
    assert.ok(Number.isSafeInteger(s.rules.notice) && s.rules.notice > 0)
    if (s.governance?.stage === 1 && s.capabilities?.scheduleRules) {
      const ttl = s.rules.windows[2]
      const draft = prepareRuleSchedule(s, ttl)
      assert.equal(draft.parent, s.rules.version)
      assert.equal(draft.earliest, Math.max(s.gear + s.rules.notice, s.deadline))
      assert.equal(draft.latest, 0xffffffff - ttl)
      assert.equal(
        draft.recommended,
        draft.earliest + 120 <= draft.latest ? draft.earliest + 120 : null,
      )
      assert.equal(prepareRuleSchedule(s, ttl, draft).hash, draft.hash)
      console.log('Rule schedule', {
        notice: draft.notice,
        earliest: draft.earliest,
        recommended: draft.recommended,
      })
    }
    assert.equal(game.target.abi, 45)
    assert.equal(game.target.revision, 11)
    assert.equal(s.capabilities.management, true)
    assert.deepEqual(frame.limits, s.limits)
    assert.deepEqual(s.limits.hard, { survey: 20, entries: 64, players: 8, buy: 1024, steps: 4096 })
    const version = s.limits.current.version
    assert.deepEqual(await council.limitVersion(s.hash, version), frame.limits.current)
    assert.deepEqual(await game.limitVersion(s.hash, version), frame.limits.current)
    assert.deepEqual(permissions({ s, pin: council.deployment }, '').actions, [])
    const founder = council.deployment.root.charter.founder
    assert.equal(council.deployment.control.creator, founder)
    assert.equal(s.finance.policy, true)
    assert.equal(s.finance.groups.length, 1)
    const [group] = s.finance.groups
    assert.deepEqual(group.members, [founder])
    assert.equal(group.threshold, 1)
    assert.equal(group.delay, 30)
    assert.equal(s.vault.finance, founder)
    const rights = permissions({ s, pin: council.deployment }, founder)
    assert.deepEqual(permissions({ s, pin: council.deployment }, address.toSS58(founder)), rights)
    assert(rights.solo && rights.tech && rights.lead && rights.actions.includes('pay'))
    assert(!rights.actions.some((a) => ['voteStage', 'rotate', 'vetoGroup'].includes(a)))
    const leader = s.governance.offices.find((o) => o.role === 2)
    if (leader && !s.limits.next)
      assert(
        permissions({ s, pin: council.deployment }, leader.holder).actions.includes(
          'scheduleLimits',
        ),
      )
    await assert.rejects(council.selectAccount(founder), /SESSION/)
    await assert.rejects(council.preview({ action: 'scheduleLimits' }), /SESSION|LOGIN|AUTH/)
    console.log(
      'One verified world',
      game.target.registry,
      s.hash,
      s.gear,
      s.count,
      s.rules.version,
    )
  } finally {
    council.close()
  }
} finally {
  game.close()
}
