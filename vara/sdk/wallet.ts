import type { Signer } from '@polkadot/types/types'
import type { WalletAdapter, WalletAccount, WalletConnection } from '@myaiworld/protocol'

interface Extension {
  enable(app: string): Promise<{
    accounts: {
      get(): Promise<WalletAccount[]>
      subscribe?(notify: (accounts: WalletAccount[]) => void): () => void
    }
    signer?: Signer
  }>
}
declare global {
  interface Window {
    injectedWeb3?: Record<string, Extension>
  }
}

const signers = new WeakMap<WalletConnection, Signer>()

export { watchNetwork, gameConfig, network as gameNetwork } from './direct.js'
export const varaWallet: WalletAdapter = {
  async atlas(genesis, address) {
    const { openAtlas } = await import('./atlas.js')
    return openAtlas(genesis, address)
  },
  async land(player, country) {
    const { openLand } = await import('./land.js')
    return openLand(player, country, signers)
  },
  async passports(player) {
    const { openPassports } = await import('./passport.js')
    return openPassports(player, signers)
  },
  names: () => Object.keys(window.injectedWeb3 ?? {}),
  connect: connectWallet,
}
export async function connectWallet(
  name: string,
  genesis: string,
  expectedAddress?: string,
  transactionOnly = false,
): Promise<WalletConnection> {
  const source = window.injectedWeb3?.[name]
  if (!source) throw Error('WALLET_UNAVAILABLE')
  const { accounts, signer } = await source.enable('MyAIWorld')
  if (!signer?.signPayload || (!transactionOnly && !expectedAddress && !signer.signRaw))
    throw Error('SIGNING_UNAVAILABLE')
  // Restored sessions may reconnect through a different SS58 display prefix.
  const decode = expectedAddress ? (await import('@polkadot/util-crypto')).decodeAddress : undefined
  const expected = decode && expectedAddress ? decode(expectedAddress) : undefined
  function matches(address: string) {
    if (!decode || !expected) return true
    try {
      const key = decode(address)
      return key.length === expected.length && expected.every((byte, i) => byte === key[i])
    } catch {
      return false
    }
  }
  const compatible = (list: WalletAccount[]) =>
    list.filter(
      (a) => a.address && (!a.genesisHash || a.genesisHash === genesis) && matches(a.address),
    )
  const connection: WalletConnection = {
    accounts: compatible(await accounts.get()),
    subscribe: accounts.subscribe
      ? (notify) => accounts.subscribe!((list) => notify(compatible(list)))
      : undefined,
    async sign(address, message) {
      if (!signer?.signRaw) throw Error('SIGNING_UNAVAILABLE')
      const data =
        '0x' +
        Array.from(new TextEncoder().encode(message), (b) => b.toString(16).padStart(2, '0')).join(
          '',
        )
      const { signature } = await signer.signRaw({ address, data, type: 'bytes' })
      return signature
    },
  }
  if (signer) signers.set(connection, signer)
  return connection
}

export type {
  Handover,
  GenesisClient,
  ProtectionRequest,
  GenesisSnapshot,
  Action as GenesisAction,
} from './genesis.js'
export async function openWilderness(
  genesis: string,
  player?: import('@myaiworld/protocol').PlayerSession,
) {
  const { openGenesis } = await import('./genesis.js')
  return openGenesis(genesis, player, signers)
}
export { worldPoint, worldId, openFrontier } from './worldGrid.js'
export { isBirthplace, validBirth, type Appearance } from './birth.js'

export { worldKey, objectKey, objectKinds } from './protocol.js'

export { amount as formatVara } from './registry.js'

export { actions as serviceActions, type ServiceAction, type Services } from './services.js'

export type { Neighbor, PublicLine } from './neighborhood.js'

export async function openFoundationGame(
  pin: import('./foundation.js').FoundationPin & { first: string },
  genesis: string,
  player?: import('@myaiworld/protocol').PlayerSession,
) {
  const { connectGame } = await import('./foundationGame.js')
  return connectGame(pin, genesis, player, signers)
}
