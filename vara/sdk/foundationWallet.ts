// Selected explicitly by a standalone DEV build. Never resolve an older address.
import { openFoundationGame, connectWallet as connect } from './wallet.js'
import { watchFinality, network } from './direct.js'
import { connectReader } from './transactions.js'
import { varaAddress } from './identity.js'
import { amount } from './registry.js'
import type { PlayerSession, NetworkStatus } from '@myaiworld/protocol'
import { selectedNetwork } from './selectedNetwork.js'
import type { NetworkSelection } from './networks.js'
import { deployment } from './networkBinding.js'
import { openFoundation } from './foundation.js'
import { plotGrid } from './plotGrid.js'
export { plotGrid }
export { address } from './address.js'
export type { NetworkSelection } from './networks.js'

const selection = { environment: 'dev' } as const
function configuration(options: NetworkSelection) {
  const { target, pin } = selectedNetwork(options, 'game')
  if (network.rpc !== target.rpc || !network.local) throw Error('NETWORK_PIN')
  return { target, survey: pin.survey, centers: pin.centers }
}

export async function createGameClient(options: NetworkSelection, player?: PlayerSession) {
  const { target, survey, centers } = configuration(options)
  const client = await openFoundationGame({ ...target, survey, centers }, target.genesis, player)
  return { ...client, plotGrid, target }
}

export async function connectWallet(...args: Parameters<typeof connect>) {
  // Ordinary builds still support node login. Direct access requires a verified world.
  if (deployment() || args[3]) {
    const { target } = configuration(selection)
    if (args[1] !== target.genesis) throw Error('DEV_CHAIN')
    const client = await createGameClient(selection)
    client.close()
  }
  return connect(...args)
}
export function watchNetwork(show: (status: NetworkStatus | null) => void) {
  const { target: pin } = configuration(selection)
  return watchFinality(show, pin.registry, pin.first, pin.world)
}
async function unavailable(): Promise<never> {
  throw Error('COUNTRY_UNAVAILABLE')
}
export const varaWallet: import('@myaiworld/protocol').WalletAdapter = {
  names: () => Object.keys(window.injectedWeb3 ?? {}),
  connect: connectWallet,
  // The shared reader also serves the wallet panel before a resident is born.
  async atlas(genesis, address) {
    if (!address) throw Error('ACCOUNT_REQUIRED')
    const { target: pin, survey, centers } = configuration(selection)
    const account = varaAddress(address)
    const reader = await connectReader({ network: 'vara', genesis, address: account }, pin.registry)
    const { api } = reader.registry
    try {
      if ((await api.rpc.chain.getBlockHash(1)).toHex() !== pin.first) throw Error('DEV_CHAIN')
      await openFoundation(reader.registry, { ...pin, survey, centers })
      return {
        close: reader.close,
        countries: unavailable,
        snapshot: unavailable,
        async availableBalance() {
          const funds = await api.derive.balances.all(account)
          return amount(funds.availableBalance.toBigInt())
        },
      }
    } catch (error) {
      reader.close()
      throw error
    }
  },
  land: unavailable,
  passports: unavailable,
}
export {
  worldPoint,
  worldId,
  openFrontier,
  isBirthplace,
  validBirth,
  worldKey,
  objectKey,
  objectKinds,
  formatVara,
  serviceActions,
  gameNetwork,
  gameConfig,
} from './wallet.js'
export type {
  GenesisAction,
  Appearance,
  Handover,
  ProtectionRequest,
  Services,
  ServiceAction,
  Neighbor,
  PublicLine,
} from './wallet.js'
export type GenesisClient = Awaited<ReturnType<typeof createGameClient>>
export type GenesisSnapshot = Awaited<ReturnType<GenesisClient['snapshot']>>

export type { Limits, LimitVersion, LimitStatus } from './foundationLimits.js'
