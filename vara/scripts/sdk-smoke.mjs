// Installed archive only. Read one shared DEV, without any account, signing or chain writes.
import assert from 'node:assert/strict'
import { varaConfig, VaraReader } from '@myaiworld/vara/node'
import { createGameClient } from '@myaiworld/vara/game'
import { createCouncilClient, councilTarget, permissions } from '@myaiworld/vara/council'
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
  const frame = await game.snapshot()
  assert(frame.plots.length >= 108 && frame.capabilities.travel && frame.capabilities.buy)
  assert.equal(frame.program, game.target.registry)
  assert.equal(game.target.genesis, status.genesisHash)
  assert.equal(game.target.revision, 1)
  globalThis.location = { origin: 'http://127.0.0.1:4178' }
  assert.deepEqual(councilTarget(selection), game.target)
  const council = await createCouncilClient(selection)
  try {
    const s = await council.snapshot(frame.at)
    assert.equal(s.hash, frame.at)
    assert.equal(s.gear, frame.block)
    assert.equal(s.count, frame.plots.length)
    assert.equal(s.rules.version, frame.protocol.rules.version)
    assert.equal(s.capabilities.management, false)
    assert.deepEqual(permissions({ s, pin: council.deployment }, '').actions, [])
    for (const call of ['connect', 'login', 'preview', 'submit'])
      await assert.rejects(council[call](), /READ_ONLY_WORLD/)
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
