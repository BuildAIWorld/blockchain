import { ApiPromise, WsProvider } from '@polkadot/api'
import type { SubmittableExtrinsic } from '@polkadot/api/types'
import type { Signer } from '@polkadot/types/types'
import { decodeAddress } from '@polkadot/util-crypto'
import { u8aToHex } from '@polkadot/util'
import type { PlayerSession, WalletAccount, WalletConnection } from '@myaiworld/protocol'
import { network, verifyTarget } from './direct.js'
import { VARA_LOCAL, DEV_WS } from './config.js'
const key = (address: string) => u8aToHex(decodeAddress(address))

// A direct wallet exposes Vara addresses to the UI. Only the extension's current
// account for that key may be passed back to its signer.
export const injectedAccounts = new WeakMap<WalletConnection, ReadonlyMap<string, WalletAccount>>()

async function finalize(
  program: string,
  tx: SubmittableExtrinsic<'promise'>,
  address: string,
  signer: Signer,
  submitted: () => void,
) {
  let stop: (() => void) | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let done = false
  try {
    await new Promise<void>((resolve, reject) => {
      timer = setTimeout(() => reject(Error('TIMEOUT')), 120000)
      const activeSigner: Signer = {
        update: signer.update?.bind(signer),
        async signPayload(payload) {
          if (done) throw Error('STALE')
          const signature = await signer.signPayload!(payload)
          if (done) throw Error('STALE')
          return signature
        },
      }
      tx.signAndSend(address, { signer: activeSigner }, (result) => {
        if (result.isError || result.dispatchError) return reject(Error('PAYMENT_FAILED'))
        if (result.status.isReady || result.status.isInBlock) submitted()
        if (result.status.isFinalized) {
          if (
            !result.events.some(
              ({ event }) =>
                event.section === 'gear' &&
                event.method === 'MessageQueued' &&
                event.data[2]?.toString() === program,
            )
          )
            return reject(Error('NOT_QUEUED'))
          resolve()
        }
      }).then((unsubscribe) => {
        if (done) unsubscribe()
        else stop = unsubscribe
      }, reject)
    })
  } finally {
    done = true
    clearTimeout(timer)
    stop?.()
  }
}

export function connectDev(player: PlayerSession, program: string) {
  return connectReader({ ...player, address: player.address ?? '' }, program)
}
export async function connectReader(
  player: Pick<PlayerSession, 'network' | 'genesis'> & { address?: string },
  program: string,
  game = false,
) {
  const expected = game ? network : { rpc: DEV_WS, local: true, genesis: VARA_LOCAL }
  if (!expected.local) verifyTarget()
  if (player.network !== 'vara' || player.genesis !== expected.genesis) throw Error('DEV_ONLY')
  if (player.address === '') throw Error('INVALID_ADDRESS')
  // Public reads supply a zero origin to Gear. Never expose it as a player.
  const owner = player.address === undefined ? '0x' + '00'.repeat(32) : key(player.address)
  const ws = new WsProvider(expected.rpc, false)
  try {
    await ws.connect()
    const api = await ApiPromise.create({ provider: ws, noInitWarn: true, throwOnConnect: true })
    if (
      api.genesisHash.toHex() !== expected.genesis ||
      (expected.local && (await api.rpc.system.chainType()).toString() !== 'Development') ||
      (!expected.local &&
        (api.registry.chainDecimals[0] !== 12 || api.registry.chainTokens[0] !== 'TVARA'))
    )
      throw Error('DEV_ONLY')
    const registry = { api, ws, owner, program }
    const head = async () => (await api.rpc.chain.getFinalizedHead()).toHex()
    return {
      registry,
      head,
      close: () => {
        void api.disconnect()
      },
    }
  } catch (error) {
    await ws.disconnect()
    throw error
  }
}

export function signingAccount(
  wallet: WalletConnection,
  signers: WeakMap<WalletConnection, Signer>,
  owner: string,
) {
  const signer = signers.get(wallet)
  const selected = wallet.accounts.find((a) => key(a.address) === owner)
  const injected = injectedAccounts.get(wallet)
  const account = selected && injected ? injected.get(selected.address) : selected
  if (!account || key(account.address) !== owner || !signer?.signPayload)
    throw Error('WALLET_MISMATCH')
  return { signer, account }
}
export { finalize }
