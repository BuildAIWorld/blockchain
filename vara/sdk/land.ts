import type { Signer } from '@polkadot/types/types'
import { u8aToHex } from '@polkadot/util'
import type {
  Cell,
  LandClient,
  LandQuote,
  LandSnapshot,
  PlayerSession,
  WalletConnection,
} from '@myaiworld/protocol'
import { distribution, gatherCall, readStock, resources } from './gather.js'
import { gatherProgram, landProgram, program } from './deployment.js'
import { landHeaders as calls } from './landHeaders.js'
import { ids, query, amount, readPassport, readCountry, unit } from './registry.js'
import { connectDev, finalize, signingAccount } from './transactions.js'

export function cellIndex({ x, z }: Cell, width: number, height: number) {
  const column = x + Math.floor(width / 2),
    row = z + Math.floor(height / 2)
  if (
    !Number.isInteger(column) ||
    !Number.isInteger(row) ||
    column < 0 ||
    row < 0 ||
    column >= width ||
    row >= height
  )
    throw Error('OUT_OF_BOUNDS')
  return row * width + column
}
export function coordinate(id: number, width: number, height: number): Cell {
  if (!Number.isInteger(id) || id < 0 || id >= width * height) throw Error('BAD_CELL')
  return {
    x: (id % width) - Math.floor(width / 2),
    z: Math.floor(id / width) - Math.floor(height / 2),
  }
}
export const snapshotType =
  '(u32,u32,u16,u16,Vec<(u16,H256,bool,i8,u16,u16,u32)>,Vec<u16>,Option<(u32,Vec<u16>,u128)>,u32)'
export const configType = '(H256,u16,u16,u128,u128,u32,u8,Vec<u16>)'
type RawPlot = [number, string, boolean, number, number, number, number]
type RawSnapshot = [
  number,
  number,
  number,
  number,
  RawPlot[],
  number[],
  [number, number[], string] | null,
  number,
]
const gasReserve = 48_000_000_000
export async function landReader(
  { registry, head }: Awaited<ReturnType<typeof connectDev>>,
  index: number,
) {
  const { owner } = registry
  if (!ids[index]) throw Error('COUNTRY')
  const at = await head()
  const config = (await query(registry, calls.Config, at, configType)) as [
    string,
    number,
    number,
    string,
    string,
    number,
    number,
    number[],
  ]
  const [passport, width, height, full, partial, window, batch, initial] = config
  if (passport !== program || BigInt(full) !== 10n * unit || BigInt(partial) !== 2n * unit)
    throw Error('CONFIG')

  const { id: country } = await readCountry({ ...registry, program: passport }, index, at)
  const cell = (id: number) => coordinate(id, width, height)
  const genesis = initial.map(cell)
  const fees = {
    symbol: 'TVARA',
    privateCell: Number(BigInt(full) / unit),
    publicCell: Number(BigInt(partial) / unit),
  }
  async function snapshot(includeStock = true): Promise<LandSnapshot> {
    const finalized = await head()
    const data = (await query(
      registry,
      calls.Snapshot + '0' + index + owner.slice(2),
      finalized,
      snapshotType,
    )) as RawSnapshot
    const [round, deadline, wood, ore, rows, pending, last, block] = data
    const plots = rows.map(([id, discoverer, privatePlot, elevation, wood, ore, round]) => ({
      ...cell(id),
      discoverer,
      private: privatePlot,
      elevation,
      wood,
      ore,
      round,
    }))
    // A missing collection program must not prevent existing land exploration.
    const stock = !includeStock
      ? undefined
      : await readStock(registry, index, finalized)
          .then((raw) =>
            resources(raw, new Map(plots.map((p) => [cellIndex(p, width, height), p]))),
          )
          .catch(() => undefined)
    return {
      stock,
      country,
      owner,
      genesis,
      width,
      height,
      plots,
      round,
      deadline,
      block,
      window,
      batch,
      fees,
      unassigned: { wood, ore },
      pending: pending.map(cell),
      last: last
        ? { round: last[0], cells: last[1].map(cell), charged: Number(BigInt(last[2]) / unit) }
        : undefined,
    }
  }
  return { snapshot, width, height, batch, full }
}

export async function openLand(
  player: PlayerSession,
  country: string,
  signers: WeakMap<WalletConnection, Signer>,
): Promise<LandClient> {
  const index = ids.findIndex((id) => id === country)
  if (index < 0) throw Error('COUNTRY')
  const { registry, head, close } = await connectDev(player, landProgram)
  const { api, owner } = registry
  try {
    if (!(await readPassport({ ...registry, program }, index, await head())))
      throw Error('PASSPORT_REQUIRED')
    const { snapshot, width, height, batch, full } = await landReader(
      { registry, head, close },
      index,
    )
    async function prepare(
      target: string,
      payload: string,
      gas: number,
      value: bigint,
      check: () => Promise<unknown>,
      confirmed: () => Promise<boolean>,
    ): Promise<LandQuote> {
      const tx = api.tx.gear!.sendMessage!(target, payload, gas, value, true)
      const rate = api.consts.gearBank!.gasMultiplier!.toJSON() as { valuePerGas: number }
      const fee =
        (await tx.paymentInfo(player.address)).partialFee.toBigInt() +
        BigInt(gas) * BigInt(rate.valuePerGas)
      const balance = await api.derive.balances.all(player.address)
      const canPay =
        balance.availableBalance.toBigInt() >=
        value + fee + BigInt(api.consts.balances!.existentialDeposit!.toString())
      let used = false
      return {
        canPay,
        networkReserve: amount(fee),
        async submit(wallet, submitted) {
          const { account, signer } = signingAccount(wallet, signers, owner)
          if (used || !canPay) throw Error('STALE')
          used = true
          await check()
          if (player.expiresAt <= Date.now() || !api.isConnected) throw Error('STALE')
          await finalize(target, tx, account.address, signer, submitted)
          for (let n = 0; n < 8; n++) {
            if (await confirmed()) return
            await new Promise((resolve) => setTimeout(resolve, 1500))
          }
          throw Error('UNCONFIRMED')
        },
      }
    }
    return {
      close,
      async gather(site, action, n) {
        const { x, z, version } = site
        const id = cellIndex({ x, z }, width, height)
        async function check() {
          const state = await snapshot()
          const current = state.stock?.sites.find((p) => p.x === x && p.z === z)
          if (!current || current.version !== version) throw Error('STALE')
          return distribution(current, owner, action, n)
        }
        const split = await check()
        const { receipt, payload } = gatherCall(registry, index, id, version, action, n)
        const quote = await prepare(gatherProgram, payload, 18_000_000_000, 0n, check, async () => {
          const last = (await readStock(registry, index, await head()))[3]
          return !!last && receipt.every((v, i) => v === last[i])
        })
        return { ...quote, ...split }
      },
      snapshot,
      async quote(round, cells) {
        const selected = [...new Set(cells.map((c) => cellIndex(c, width, height)))].sort(
          (a, b) => a - b,
        )
        if (!selected.length || selected.length > batch) throw Error('INVALID_BATCH')
        async function check() {
          const state = await snapshot()
          if (
            state.round !== round ||
            state.pending.length ||
            (state.deadline && state.deadline <= state.block)
          )
            throw Error('STALE')
          const known = [...state.genesis, ...state.plots]
          for (const id of selected) {
            const { x, z } = coordinate(id, width, height)
            const distance = ({ x: a, z: b }: Cell) => Math.abs(x - a) + Math.abs(z - b)
            if (known.some((c) => !distance(c)) || !known.some((c) => distance(c) === 1))
              throw Error('NOT_FRONTIER')
          }
        }
        await check()
        const payload =
          calls.Register +
          u8aToHex(api.createType('(u8,u32,Vec<u16>)', [index, round, selected]).toU8a()).slice(2)
        const value = BigInt(full) * BigInt(selected.length)
        // Constant gas budget covers the asynchronous passport check and scheduled settlement.
        return prepare(landProgram, payload, gasReserve, value, check, async () => {
          const state = await snapshot()
          const accepted =
            state.round === round
              ? state.pending
              : state.last?.round === round
                ? state.last.cells
                : []
          return (
            accepted.length === selected.length &&
            accepted.every((c, i) => cellIndex(c, width, height) === selected[i])
          )
        })
      },
    }
  } catch (e) {
    close()
    throw e
  }
}
