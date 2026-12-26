import type { ChainReader, IdentityProvider } from '@myaiworld/protocol'
import { varaConfig, varaIdentity, VaraReader } from '@myaiworld/vara/node'
import { openWilderness, type GenesisSnapshot } from '@myaiworld/vara/game'
import { open, type CouncilPin, type CouncilClient } from '@myaiworld/vara/council'
const config = varaConfig()
const reader: ChainReader = new VaraReader(config)
const auth: IdentityProvider = varaIdentity(config.genesis)
const game = async (): Promise<GenesisSnapshot> => (await openWilderness(config.genesis)).snapshot()
const council = (pin: CouncilPin): Promise<CouncilClient> => open(pin)
