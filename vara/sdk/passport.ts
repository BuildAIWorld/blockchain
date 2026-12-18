import { ApiPromise, WsProvider } from '@polkadot/api'
import type { SubmittableExtrinsic } from '@polkadot/api/types'
import type { Signer } from '@polkadot/types/types'
import { decodeAddress } from '@polkadot/util-crypto'
import { u8aToHex } from '@polkadot/util'
import type { PassportClient, PlayerSession, WalletConnection } from '@myaiworld/protocol'
import { VARA_LOCAL } from './config.js'
import { program } from './deployment.js'
import {
  amount,
  ids,
  price,
  purchasePayload,
  query,
  readCountry,
  readPassport,
} from './registry.js'

const key = (address: string) => u8aToHex(decodeAddress(address))

async function finalize(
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

export async function openPassports(
  player: PlayerSession,
  signers: WeakMap<WalletConnection, Signer>,
): Promise<PassportClient> {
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
      close() {
        void api.disconnect()
      },
      async list() {
        const at = await head()
        return Promise.all(
          ids.map(async (_, index) => ({
            ...(await readCountry(registry, index, at)),
            passport: await readPassport(registry, index, at),
          })),
        )
      },
      async quote(country, profile) {
        const index = ids.findIndex((id) => id === country)
        if (index < 0) throw Error('COUNTRY')
        const at = await head()
        await readCountry(registry, index, at)
        const payload = purchasePayload(index, profile)
        const serial = await query(registry, payload, at, 'u32', price)
        if (!serial) throw Error('REJECTED')
        const gas = await ws.send<{ min_limit: number; burned: number }>(
          'gear_calculateGasForHandle',
          [owner, program, payload, price, true],
        )
        const limit = Math.ceil(gas.min_limit * 1.3)
        if (!Number.isSafeInteger(limit) || limit <= 0 || limit > 5_000_000_000) throw Error('GAS')
        const tx = api.tx.gear!.sendMessage!(program, payload, limit, price, true)
        const fee = (await tx.paymentInfo(player.address)).partialFee.toBigInt()
        const multiplier = api.consts.gearBank!.gasMultiplier!.toJSON() as { valuePerGas: number }
        const rate = BigInt(multiplier.valuePerGas)
        const balance = await api.derive.balances.all(player.address)
        const required =
          BigInt(price) +
          fee +
          BigInt(limit) * rate +
          BigInt(api.consts.balances!.existentialDeposit!.toString())
        const canPay = balance.availableBalance.toBigInt() >= required
        let used = false
        return {
          canPay,
          estimatedFee: amount(fee + BigInt(gas.burned) * rate),
          async pay(wallet, submitted) {
            const signer = signers.get(wallet)
            const account = wallet.accounts.find((a) => key(a.address) === owner)
            if (!account || !signer?.signPayload) throw Error('WALLET_MISMATCH')
            if (!canPay || used || player.expiresAt <= Date.now() || !api.isConnected)
              throw Error('STALE')
            used = true
            if (await readPassport(registry, index, await head())) throw Error('DUPLICATE')
            if (!api.isConnected || player.expiresAt <= Date.now()) throw Error('STALE')
            await finalize(tx, account.address, signer, submitted)
            // Gear can process a queued message after its extrinsic has finalized.
            for (let n = 0; n < 16; n++) {
              const book = await readPassport(registry, index, await head())
              if (
                book &&
                book.name === profile.name &&
                book.bio === profile.bio &&
                book.avatar === profile.avatar
              )
                return book
              await new Promise((resolve) => setTimeout(resolve, 1500))
            }
            throw Error('UNCONFIRMED')
          },
        }
      },
    }
  } catch (error) {
    await ws.disconnect()
    throw error
  }
}
