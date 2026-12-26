import type { WalletConnection, PlayerSession } from '@myaiworld/protocol'
import type { Signer } from '@polkadot/types/types'
import { signingAccount, finalize } from './transactions.js'
import type { Foundation, Connection, Snapshot } from './foundation.js'
import type { GameAction } from './foundationActions.js'
import { gameQuote } from './foundationActions.js'
import { paymentAt, type OrderKey } from './foundationMap.js'
import type { GameRules } from './foundationRules.js'
import { amount } from './registry.js'

// A wallet prompt may outlive the active reader or account. Never submit its stale response.
export function checkedSigner(signer: Signer, verify: () => Promise<void>): Signer {
  return {
    async signPayload(payload) {
      await verify()
      const signature = await signer.signPayload!(payload)
      await verify()
      return signature
    },
    update: signer.update?.bind(signer),
  }
}

type Call = { program: string; payload: string; value: bigint }
export function checkout(
  client: Foundation,
  connection: Connection,
  player: PlayerSession | undefined,
  signers: WeakMap<WalletConnection, Signer>,
) {
  const { api, owner, ws } = connection
  const storage = [
    'foundation',
    player?.genesis,
    connection.first,
    client.world,
    client.registry,
    owner,
  ].join('/')
  const previous = ['foundation', client.world, owner].join('/')
  let last: OrderKey | undefined
  try {
    // A legacy key cannot establish a chain binding. Keep it untouched for old clients.
    const saved = globalThis.localStorage?.getItem(connection.first ? storage : previous)
    const [r, n] = saved?.split('/') ?? []
    if (
      (r === '3' || r === '4' || r === '5') &&
      n &&
      /^[1-9][0-9]{0,38}$/.test(n) &&
      BigInt(n) < 2n ** 128n
    )
      last = { role: Number(r) as OrderKey['role'], nonce: BigInt(n) }
  } catch {
    /* Memory only. */
  }
  function remember(key: OrderKey) {
    last = key
    try {
      globalThis.localStorage?.setItem(
        connection.first ? storage : previous,
        key.role + '/' + key.nonce,
      )
    } catch {
      /* Memory only. */
    }
  }
  async function estimate(build: (snap: Snapshot) => Promise<Call>, initial?: Call) {
    if (!player?.address || player.expiresAt <= Date.now()) throw Error('WALLET_REQUIRED')
    const { program, payload, value } = initial ?? (await build(await client.snapshot()))
    if (value < 0n || value > BigInt(Number.MAX_SAFE_INTEGER)) throw Error('AMOUNT')
    async function simulate() {
      const gas = await ws.send<{ min_limit: number }>('gear_calculateGasForHandle', [
        owner,
        program,
        payload,
        Number(value),
        true,
      ])
      if (!Number.isSafeInteger(gas.min_limit) || gas.min_limit < 1) throw Error('GAS')
      return gas.min_limit
    }
    const gas = Math.min(
      Math.ceil((await simulate()) * 1.25),
      Number(api.consts.gearGas!.blockGasLimit!.toString()),
    )
    const tx = api.tx.gear!.sendMessage!(program, payload, gas, value, true)
    const rate = api.consts.gearBank!.gasMultiplier!.toJSON() as {
      valuePerGas: number
    }
    const fee = async () =>
      (await tx.paymentInfo(player.address!)).partialFee.toBigInt() +
      BigInt(gas) * BigInt(rate.valuePerGas)
    const reserve = await fee()
    const available = async () =>
      (await api.derive.balances.all(player.address!)).availableBalance.toBigInt() >=
      value + reserve + BigInt(api.consts.balances!.existentialDeposit!.toString())
    const canPay = await available()
    let used = false
    return {
      canPay,
      endpoint: program,
      reserve: amount(reserve),
      maximum: amount(reserve + value),
      value: amount(value),
      async submit(wallet: WalletConnection, onSent: () => void = () => {}) {
        if (used || !canPay || player.expiresAt <= Date.now()) throw Error('STALE')
        used = true
        const current = await build(await client.snapshot())
        if (
          current.program !== program ||
          current.payload !== payload ||
          current.value !== value ||
          (await simulate()) > gas ||
          (await fee()) > reserve ||
          !(await available())
        )
          throw Error('QUOTE_CHANGED')
        const { account, signer } = signingAccount(wallet, signers, owner)
        const checkSession = async () => {
          await connection.revalidate?.()
          const current = signingAccount(wallet, signers, owner)
          if (
            player.expiresAt <= Date.now() ||
            current.signer !== signer ||
            current.account.address !== account.address
          )
            throw Error('STALE')
        }
        await finalize(program, tx, account.address, checkedSigner(signer, checkSession), onSent)
      },
    }
  }
  async function payment(
    action: Exclude<GameAction, { kind: 'say' | 'reserve' }>,
    shown?: GameRules,
  ) {
    const a = structuredClone(action)
    const rules = structuredClone(shown)
    const initial = await gameQuote(client, await client.snapshot(), a, rules)
    const { role } = initial
    if (role === 6) throw Error('LEDGER')
    const key = { role, nonce: a.nonce } satisfies OrderKey
    const quote = await estimate((s) => gameQuote(client, s, a, rules), initial)
    return {
      ...quote,
      nonce: String(key.nonce),
      async submit(
        wallet: WalletConnection,
        progress?: (state: 'submitted' | 'finalized') => void,
      ) {
        await quote.submit(wallet, () => {
          remember(key)
          progress?.('submitted')
        })
        remember(key)
        progress?.('finalized')
        for (let i = 0; i < 8; i++) {
          const result = await paymentAt(await client.snapshot(), key)
          if (result && !(result.action === 2 && result.state === 1)) {
            if (
              (result.state === 0 && !result.purchase && !result.arrivedOnly) ||
              result.state === 3
            )
              throw Error('REJECTED')
            return result
          }
          await new Promise((resolve) => setTimeout(resolve, 1500))
        }
        throw Error('RECEIPT_PENDING')
      },
    }
  }
  return { payment, estimate, recent: () => last }
}
