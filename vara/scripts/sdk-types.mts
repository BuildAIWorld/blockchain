// Run from a clean install both with and without the SDK's direct condition.
import { strict as assert } from 'node:assert'
import type { ChainReader, IdentityProvider } from '@myaiworld/protocol'
import { address as nodeAddress, varaConfig, varaIdentity, VaraReader } from '@myaiworld/vara/node'
import { directCondition, varaNetworks } from '@myaiworld/vara/networks'
import { address as gameAddress, createGameClient, type GenesisSnapshot } from '@myaiworld/vara/game'
import {
  address as councilAddress,
  createCouncilClient,
  councilTarget,
  prepareRuleSchedule,
  type CouncilClient,
  type PreparedRuleSchedule,
  type RuleComparison,
  type World,
} from '@myaiworld/vara/council'

const config = varaConfig()
const reader: ChainReader = new VaraReader(config)
const auth: IdentityProvider = varaIdentity(config.genesis)
const hex = '0x' + 'ab'.repeat(32)
const vara = auth.normalize(hex)
for (const address of [gameAddress, councilAddress, nodeAddress]) {
  assert(address.isValid(vara) && address.equals(hex, vara))
  assert.equal(address.toHex(vara), hex)
  assert.equal(address.toSS58(hex), vara)
  assert.equal(address.shorten(hex), vara.slice(0, 6) + '…' + vara.slice(-5))
}
const dev = { environment: 'dev' } as const
const game = async (): Promise<GenesisSnapshot> => (await createGameClient(dev)).snapshot()
const council = (): Promise<CouncilClient> => createCouncilClient(dev)
const prepare: (world: World, ttl: number, previous?: PreparedRuleSchedule) => PreparedRuleSchedule =
  prepareRuleSchedule
assert.equal(typeof prepare, 'function')
assert.equal(varaNetworks.dev.genesis, config.genesis)
assert.throws(() => directCondition('main'))
assert.throws(() => directCondition('test'))
await assert.rejects(createGameClient({ environment: 'main' }), /WORLD_UNCONFIGURED/)
await assert.rejects(createCouncilClient({ environment: 'test' }), /WORLD_UNCONFIGURED/)
if (false) {
  const active = await createGameClient(dev)
  const frame = await active.snapshot()
  const site: number = await active.randomBirthplace()
  await active.randomBirthplace(site)
  // @ts-expect-error ABI 45 accepts every revealed cell.
  void frame.habitable
  const terrain: 8 = frame.protocol.terrain
  const generated: number = frame.generated.wood + frame.generated.ore
  assert.equal(typeof (terrain + generated + frame.wood + frame.ore), 'number')
  // @ts-expect-error ABI 44 no longer has a world wood budget.
  void frame.protocol.wood
  // @ts-expect-error ABI 44 no longer has a world ore budget.
  void frame.protocol.ore
  await active.services(frame)
  const expiry: number | undefined = frame.surveyTiming?.expiryBlock
  const record = await active.evidence(frame.at, 1)
  // @ts-expect-error ABI 44 has no external randomness witness.
  void record.witness
  assert.equal(typeof frame.observation, 'number')
  assert.equal(typeof frame.grace, 'number')
  void expiry
  const plot = (await game()).plots[0]!
  const deadline: number = plot.until
  assert(Number.isInteger(deadline))
  // @ts-expect-error Primary eligibility is determined by title and deadline.
  void plot.sale
  const client = await council()
  const comparison: RuleComparison = await client.ruleComparison!(hex, 1)
  assert.equal(comparison.version, 1)
  const selected: string = await (await council()).selectAccount(vara)
  assert.equal(selected, hex)
  // @ts-expect-error Addresses are never accepted as input.
  await createCouncilClient({ environment: 'dev', registry: '0x00' })
}
Object.defineProperty(globalThis, 'location', { value: { origin: 'http://127.0.0.1:4178' } })
if (process.execArgv.includes('--conditions=' + directCondition('dev'))) {
  assert.equal(councilTarget(dev).genesis, config.genesis)
  assert.equal(councilTarget(dev).abi, 45)
  await assert.rejects(createGameClient(dev), /LOCAL_ONLY/)
} else {
  assert.throws(() => councilTarget(dev), /WORLD_UNCONFIGURED/)
  await assert.rejects(createGameClient(dev), /WORLD_UNCONFIGURED/)
  await assert.rejects(createCouncilClient(dev), /WORLD_UNCONFIGURED/)
}
