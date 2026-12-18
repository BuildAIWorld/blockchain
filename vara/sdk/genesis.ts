import { u8aToHex } from '@polkadot/util'
import type { PlayerSession, WalletConnection } from '@myaiworld/protocol'
import type { Signer } from '@polkadot/types/types'
import { genesisHeaders as calls } from './genesisHeaders.js'
import { wildernessProgram as program } from './genesisDeployment.js'
import { amount, query, unit } from './registry.js'
import { connectReader, finalize, signingAccount } from './transactions.js'
import { worldPoint } from './worldGrid.js'

type Row = [
  number,
  string,
  string,
  boolean,
  number,
  number,
  number,
  number,
  number,
  boolean,
  [number, number],
  number,
]
type Status = [
  number,
  number,
  number,
  number,
  string,
  number,
  number[],
  [number, number[], string] | null,
]
const zero = '0x' + '00'.repeat(32)
export type Action = 'explore' | 'buy' | 'expire' | 'wood' | 'ore' | 'prepare'
export type GenesisClient = Awaited<ReturnType<typeof openGenesis>>
export type GenesisSnapshot = Awaited<ReturnType<GenesisClient['snapshot']>>
export async function openGenesis(
  genesis: string,
  player: PlayerSession | undefined,
  signers: WeakMap<WalletConnection, Signer>,
) {
  const { registry, head, close } = await connectReader(
    player ?? { network: 'vara', genesis },
    program,
  )
  const { api, owner } = registry
  try {
    const [initialSide, cap, centers, fee, price, priority, window, batch, developer] =
      (await query(
        registry,
        calls.Config,
        await head(),
        '(u32,u64,Vec<u64>,u128,u128,u32,u32,u8,H256)',
      )) as [number, number, number[], string, string, number, number, number, string]
    if (
      initialSide !== 256 ||
      Number(cap) !== 39765626880 ||
      BigInt(fee) !== unit / 100n ||
      BigInt(price) !== unit ||
      centers.length !== 12 ||
      new Set(centers).size !== centers.length
    )
      throw Error('CONFIG')
    const encode = (type: string, data: unknown) =>
      u8aToHex(api.createType(type, data).toU8a()).slice(2)

    async function load(at: string, count: number) {
      const rows: Row[] = []
      while (rows.length < count) {
        const page = (await query(
          registry,
          calls.Page + encode('u64', (rows.at(-1)?.[0] ?? -1) + 1),
          at,
          'Vec<(u64,H256,H256,bool,i8,u32,u32,u32,u32,bool,[u32;2],u8)>',
        )) as Row[]
        if (!page.length) throw Error('PAGE')
        rows.push(...page)
      }
      return rows.map(
        ([
          id,
          found,
          title,
          sale,
          elevation,
          wood,
          ore,
          until,
          round,
          prepared,
          initial,
          mask,
        ]) => ({
          id,
          ...worldPoint(id),
          prepared,
          initial,
          mask,
          discoverer: found === zero ? undefined : found,
          owner: title === zero ? undefined : title,
          sale,
          elevation,
          wood,
          ore,
          until,
          round,
        }),
      )
    }
    let cache: { version: string; plots: Awaited<ReturnType<typeof load>> } | undefined
    // Keep only a public lookup key. Never restore a signature or resubmit a payment.
    const storageKey = ['wilderness', genesis, program, owner].join('/')
    let recent: string | undefined
    try {
      const stored = globalThis.localStorage?.getItem(storageKey)
      if (stored && /^[1-9][0-9]{0,38}$/.test(stored) && BigInt(stored) < 2n ** 128n)
        recent = stored
    } catch {
      /* Storage can be disabled. */
    }
    function submitted(nonce: string) {
      recent = nonce
      try {
        globalThis.localStorage?.setItem(storageKey, nonce)
      } catch {
        /* Use the live session. */
      }
    }
    async function snapshot() {
      const at = await head()
      const [block, round, deadline, count, burn, sales, pending, last] = (await query(
        registry,
        calls.Status + owner.slice(2),
        at,
        '(u32,u32,u32,u64,u128,u64,Vec<u64>,Option<(u32,Vec<u64>,u128)>)',
      )) as Status
      const [harvests, wood, ore] = (await query(
        registry,
        calls.Inventory + owner.slice(2),
        at,
        '(u64,u64,u64)',
      )) as [number, number, number]
      const [side, active, seed, prepared] = (await query(
        registry,
        calls.Territory,
        at,
        '(u32,u64,u32,u64)',
      )) as [number, number, number, number]
      const version = [count, sales, harvests, prepared, active].join('/')
      if (cache?.version !== version) cache = { version, plots: await load(at, count) }
      return {
        latest: recent ? await receipt(recent, at) : undefined,
        wood,
        ore,
        side,
        active,
        seed,
        cap: Number(cap),
        centers,
        priority,
        window,
        batch,
        developer,
        block,
        round,
        deadline,
        plots: cache.plots,
        burn: amount(BigInt(burn)),
        sales,
        pending,
        last,
        owner: owner === zero ? undefined : owner,
      }
    }
    async function receipt(nonce: string, at?: string) {
      const result = (await query(
        registry,
        calls.Receipt + owner.slice(2) + encode('u128', nonce),
        at ?? (await head()),
        'Option<(u8,u8,u32,Vec<u64>,u128,u128)>',
      )) as [number, number, number, number[], string, string] | null
      if (!result) return undefined
      const [action, state, round, ids, paid, refund] = result
      return {
        action,
        state,
        round,
        ids,
        paid: amount(BigInt(paid)),
        refund: amount(BigInt(refund)),
      }
    }
    async function quote(action: Action, ids: number[], round: number) {
      if (!player || player.genesis !== genesis || player.expiresAt <= Date.now())
        throw Error('SESSION')
      if (
        action !== 'expire' &&
        (!ids.length || ids.length > batch || new Set(ids).size !== ids.length)
      )
        throw Error('SELECTION')
      const resource = action === 'wood' || action === 'ore' ? action : undefined
      const remaining = resource ? cache?.plots.find((p) => p.id === ids[0])?.[resource] : undefined
      if (resource && (!remaining || ids.length !== 1)) throw Error('NO_RESOURCE')
      const nonce = BigInt(
        '0x' +
          Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) =>
            b.toString(16).padStart(2, '0'),
          ).join(''),
      ).toString()
      if (action === 'prepare' && ids.length !== 1) throw Error('SELECTION')
      const payload = resource
        ? calls.Harvest +
          encode('(u128,u64,u8,u32,u32)', [
            nonce,
            ids[0],
            resource === 'wood' ? 0 : 1,
            remaining,
            1,
          ])
        : action === 'prepare'
          ? calls.PrepareLand + encode('(u128,u64)', [nonce, ids[0]])
          : action === 'buy'
            ? calls.Buy + encode('(u128,Vec<u64>)', [nonce, ids])
            : action === 'expire'
              ? calls.Expire + encode('(u128,u32)', [nonce, round])
              : calls.Register + encode('(u128,u32,Vec<u64>)', [nonce, round, ids])
      const value =
        action === 'buy' || action === 'explore'
          ? BigInt(action === 'buy' ? price : fee) * BigInt(ids.length)
          : 0n
      const gas = 48000000000
      const tx = api.tx.gear!.sendMessage!(program, payload, gas, value, true)
      const rate = api.consts.gearBank!.gasMultiplier!.toJSON() as { valuePerGas: number }
      const reserve =
        (await tx.paymentInfo(player.address)).partialFee.toBigInt() +
        BigInt(gas) * BigInt(rate.valuePerGas)
      const canPay =
        (await api.derive.balances.all(player.address)).availableBalance.toBigInt() >=
        value + reserve + BigInt(api.consts.balances!.existentialDeposit!.toString())
      let sent = false
      return {
        nonce,
        value: amount(value),
        reserve: amount(reserve),
        canPay,
        async submit(wallet: WalletConnection) {
          if (!canPay || sent || player.expiresAt <= Date.now()) throw Error('STALE')
          sent = true
          const { account, signer } = signingAccount(wallet, signers, owner)
          await finalize(program, tx, account.address, signer, () => submitted(nonce))
          submitted(nonce)
          for (let retry = 0; retry < 8; retry++) {
            const result = await receipt(nonce)
            if (result) {
              if (result.state === 0 || result.state === 3) throw Error('REJECTED')
              return result
            }
            await new Promise((resolve) => setTimeout(resolve, 1500))
          }
          throw Error('RECEIPT_PENDING')
        },
      }
    }
    return { snapshot, quote, receipt, close }
  } catch (e) {
    close()
    throw e
  }
}
