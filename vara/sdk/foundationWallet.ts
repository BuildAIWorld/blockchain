// Selected explicitly by a standalone DEV build. Never resolve an older address.
import { openFoundationGame, connectWallet } from './wallet.js'
import { watchFinality, network } from './direct.js'
import { connectReader } from './transactions.js'
import { varaAddress } from './identity.js'
import { amount } from './registry.js'
import type { PlayerSession, NetworkStatus } from '@myaiworld/protocol'
declare const __foundationWorld: { registry: string; world: string; first: string }
function configuration() {
  if (
    typeof __foundationWorld === 'undefined' ||
    network.rpc !== 'ws://127.0.0.1:9944' ||
    !network.local ||
    ![__foundationWorld.registry, __foundationWorld.world, __foundationWorld.first].every(
      (id) => /^0x[a-f0-9]{64}$/.test(id) && BigInt(id) !== 0n,
    )
  )
    throw Error('WORLD_PIN')
  return __foundationWorld
}
export function openWilderness(genesis: string, player?: PlayerSession) {
  return openFoundationGame(configuration(), genesis, player)
}
export function watchNetwork(show: (status: NetworkStatus | null) => void) {
  const pin = configuration()
  return watchFinality(show, pin.registry, pin.first)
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
    const pin = configuration()
    const account = varaAddress(address)
    const reader = await connectReader({ network: 'vara', genesis, address: account }, pin.registry)
    const { api } = reader.registry
    try {
      if ((await api.rpc.chain.getBlockHash(1)).toHex() !== pin.first) throw Error('DEV_CHAIN')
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
export { connectWallet }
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
export type GenesisClient = Awaited<ReturnType<typeof openWilderness>>
export type GenesisSnapshot = Awaited<ReturnType<GenesisClient['snapshot']>>
