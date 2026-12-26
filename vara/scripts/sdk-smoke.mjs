// Run from a clean consumer directory with only the candidate package installed.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { Keyring } from '@polkadot/api'
import { cryptoWaitReady } from '@polkadot/util-crypto'
import { u8aToHex } from '@polkadot/util'
import { varaConfig, varaIdentity, VaraReader, validateDeployment } from '@myaiworld/vara/node'
import { openWilderness } from '@myaiworld/vara/game'
import { open, permissions } from '@myaiworld/vara/council'

const [game, council] = process.argv.slice(2, 4).map((path) => JSON.parse(readFileSync(path, 'utf8')))
const config = varaConfig()
const status = await new VaraReader(config).status()
assert.equal(status.genesisHash, config.genesis)
await assert.rejects(
  new VaraReader(config, async () => {
    throw Error('UNREACHABLE')
  }).status(),
  /UNREACHABLE/,
)
await cryptoWaitReady()
const account = new Keyring({ type: 'sr25519' }).addFromUri('//Alice')
const identity = varaIdentity(config.genesis)
const addr = identity.normalize(account.address)
const sig = u8aToHex(account.sign('test'))
assert(await identity.verify(addr, 'test', sig))
assert(!(await identity.verify(addr, 'altered', sig)))
assert.equal(typeof globalThis.window, 'undefined')
console.log('Node status and identity verified', status.finalizedHeight)
assert(game.verified && council.verified)
for (const bad of [
  { abi: 28 },
  { deployment: 30 },
  { network: game.pin.block },
  { codes: game.pin.codes.slice(1) },
  { groups: [[]] },
]) {
  assert.throws(() => validateDeployment({ ...game.pin, ...bad }, 'game'))
}
assert.throws(() =>
  validateDeployment({ ...council.pin, groups: [[council.pin.birth]] }, 'council'),
)
globalThis.location = { origin: 'http://127.0.0.1:4178' }
const readOnly = await open(validateDeployment(game.pin, 'council').pin)
try {
  const s = await readOnly.snapshot()
  assert.equal(s.capabilities.management, false)
  assert.deepEqual(permissions({ s, pin: game.pin }, addr).actions, [])
  await assert.rejects(readOnly.login(addr))
} finally {
  readOnly.close()
}
for (const bad of [{ abi: 28 }, { codes: [] }, { network: game.first }, { block: '' }])
  assert.throws(() => validateDeployment({ ...game.pin, ...bad }, 'game'))
globalThis.__foundationWorld = validateDeployment(game.pin, 'game').world
const client = await openWilderness(config.genesis)
try {
  const frame = await client.snapshot()
  assert(frame.plots.length >= 108 && frame.capabilities.travel && frame.capabilities.buy)
  assert.equal(frame.protocol.rules.buy, 1000000000000n)
  assert.equal(frame.protocol.rules.speechCooldown, 5)
  console.log('Game', frame.block, frame.plots.length, frame.protocol.rules.version)
} finally {
  client.close()
}
globalThis.location = { origin: 'http://127.0.0.1:4178' }
globalThis.__councilRehearsal = true
const { pin } = validateDeployment(council.pin, 'council')
const c = await open(pin)
try {
  const current = await c.snapshot()
  assert(current.capabilities.management)
  assert(current.rules.version >= 2)
  // Pruning old block state does not remove the append-only rule history.
  const after = await c.snapshot(current.hash)
  const original = await c.inspect(after.hash, 'world:Settlement.RuleByVersion', { id: '1' })
  assert.equal(original[0], 1)
  if (process.argv.includes('--archive')) {
    const [before, scheduled] = await Promise.all(
      council.transition.blocks.slice(0, 2).map((at) => c.snapshot(at)),
    )
    assert.equal(before.rules.version, 1)
    assert.deepEqual(before.rules.actualSpeech, [7, 150])
    assert.equal(scheduled.rules.version, 2)
  }
  assert.equal(after.rules.version, 2)
  assert.equal(after.rules.explore, '0')
  assert.equal(after.rules.buy, '1')
  assert.deepEqual(after.rules.actualSpeech, [7, 150])
  assert.deepEqual(after.rules.burns, [10000, 0, 10000, 5000, 10000])
  assert(permissions({ s: after, pin }, pin.root.charter.founder).actions.includes('scheduleRules'))
  assert.equal(c.catalog.length, 235)
  const data = await c.inspect(after.hash, 'world:Settlement.RuleByVersion', { id: '2' })
  assert.equal(data[0], 2)
  console.log('Council', current.gear, c.catalog.length, after.rules)
} finally {
  c.close()
}
