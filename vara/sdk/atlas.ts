import type { AtlasReader, LandSnapshot } from '@myaiworld/protocol'
import { landProgram, program } from './deployment.js'
import { landReader } from './land.js'
import { amount, ids, readCountry, readPassport } from './registry.js'
import { connectReader } from './transactions.js'

// No signer or write client is handed to a visitor, even with a connected account.
export async function openAtlas(genesis: string, address?: string): Promise<AtlasReader> {
  const connection = await connectReader({ network: 'vara', genesis, address }, landProgram, true)
  const registry = { ...connection.registry, program }
  const readers = new Map<number, Awaited<ReturnType<typeof landReader>>>()
  async function snapshot(country: string, includeStock = true): Promise<LandSnapshot> {
    const index = ids.findIndex((id) => country === id)
    const reader = readers.get(index) ?? (await landReader(connection, index))
    readers.set(index, reader)
    const state = await reader.snapshot(includeStock)
    if (address) return state
    return { ...state, owner: '', last: undefined, pending: [] }
  }
  return {
    close: connection.close,
    snapshot,
    async availableBalance() {
      if (!address) throw Error('ACCOUNT_REQUIRED')
      const funds = await registry.api.derive.balances.all(address)
      return amount(funds.availableBalance.toBigInt())
    },
    async countries() {
      const at = await connection.head()
      return Promise.all(
        ids.map(async (id, index) => {
          const country = await readCountry(registry, index, at)
          const passport = address ? await readPassport(registry, index, at) : undefined
          const state = await snapshot(id, false).catch(() => undefined)
          return {
            ...country,
            passport,
            ...(state && {
              explored: state.genesis.length + state.plots.length,
              total: state.width * state.height,
              owned: address
                ? state.plots.filter((p) => p.private && p.discoverer === state.owner).length
                : undefined,
            }),
          }
        }),
      )
    },
  }
}
