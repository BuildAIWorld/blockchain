import type { Signer } from '@polkadot/types/types'
import type { PassportClient, PlayerSession, WalletConnection } from '@myaiworld/protocol'
import { connectDev, finalize, signingAccount } from './transactions.js'
import { receiptFor } from './passportReceipt.js'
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

export async function openPassports(
  player: PlayerSession,
  signers: WeakMap<WalletConnection, Signer>,
): Promise<PassportClient> {
  const { registry, head, close } = await connectDev(player, program)
  const { api, ws, owner } = registry
  return {
    close,
    receipt(country, book) {
      return receiptFor(
        registry,
        ids.findIndex((id) => id === country),
        book,
      )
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
          const { signer, account } = signingAccount(wallet, signers, owner)
          if (!canPay || used || player.expiresAt <= Date.now() || !api.isConnected)
            throw Error('STALE')
          used = true
          if (await readPassport(registry, index, await head())) throw Error('DUPLICATE')
          if (!api.isConnected || player.expiresAt <= Date.now()) throw Error('STALE')
          await finalize(program, tx, account.address, signer, submitted)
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
}
