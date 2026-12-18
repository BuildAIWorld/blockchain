import { ApiPromise, WsProvider } from '@polkadot/api'
import type { SubmittableExtrinsic } from '@polkadot/api/types'
import type { Signer } from '@polkadot/types/types'
import { decodeAddress } from '@polkadot/util-crypto'
import { u8aToHex } from '@polkadot/util'
import type { PlayerSession, WalletConnection } from '@myaiworld/protocol'
import { VARA_LOCAL } from './config.js'
const key = (address: string) => u8aToHex(decodeAddress(address))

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
      tx.signAndSend(address, { signer }, (result) => {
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

export async function connectDev(player: PlayerSession, program: string) {
  if (player.network !== 'vara' || player.genesis !== VARA_LOCAL) throw Error('DEV_ONLY')
  const owner = key(player.address)
  const ws = new WsProvider('ws://127.0.0.1:9944', false)
  try {
    await ws.connect()
    const api = await ApiPromise.create({ provider: ws, noInitWarn: true, throwOnConnect: true })
    if (
      api.genesisHash.toHex() !== VARA_LOCAL ||
      (await api.rpc.system.chainType()).toString() !== 'Development'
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
  const account = wallet.accounts.find((a) => key(a.address) === owner)
  if (!account || !signer?.signPayload) throw Error('WALLET_MISMATCH')
  return { signer, account }
}
export { finalize }
