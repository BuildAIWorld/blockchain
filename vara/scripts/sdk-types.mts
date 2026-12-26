// Run from a clean install both with and without the SDK's direct condition.
import { strict as assert } from 'node:assert'
import type { ChainReader, IdentityProvider } from '@myaiworld/protocol'
import { varaConfig, varaIdentity, VaraReader } from '@myaiworld/vara/node'
import { directCondition, varaNetworks } from '@myaiworld/vara/networks'
import { createGameClient, type GenesisSnapshot } from '@myaiworld/vara/game'
import { createCouncilClient, councilTarget, type CouncilClient } from '@myaiworld/vara/council'

const config = varaConfig()
const reader: ChainReader = new VaraReader(config)
const auth: IdentityProvider = varaIdentity(config.genesis)
const dev = { environment: 'dev' } as const
const game = async (): Promise<GenesisSnapshot> => (await createGameClient(dev)).snapshot()
const council = (): Promise<CouncilClient> => createCouncilClient(dev)
assert.equal(varaNetworks.dev.genesis, config.genesis)
assert.throws(() => directCondition('main'))
assert.throws(() => directCondition('test'))
await assert.rejects(createGameClient({ environment: 'main' }), /WORLD_UNCONFIGURED/)
await assert.rejects(createCouncilClient({ environment: 'test' }), /WORLD_UNCONFIGURED/)
if (false) {
  // @ts-expect-error Addresses are never accepted as input.
  await createCouncilClient({ environment: 'dev', registry: '0x00' })
}
Object.defineProperty(globalThis, 'location', { value: { origin: 'http://127.0.0.1:4178' } })
if (process.execArgv.includes('--conditions=' + directCondition('dev'))) {
  assert.equal(councilTarget(dev).genesis, config.genesis)
  await assert.rejects(createGameClient(dev), /LOCAL_ONLY/)
} else {
  assert.throws(() => councilTarget(dev), /WORLD_UNCONFIGURED/)
  await assert.rejects(createGameClient(dev), /WORLD_UNCONFIGURED/)
}
