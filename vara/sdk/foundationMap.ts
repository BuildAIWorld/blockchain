// One finalized state across the geography, title and identity programs.
import type { Foundation, Snapshot } from './foundation.js'
import { available, type LimitStatus } from './foundationLimits.js'
import type { GenesisSnapshot } from './genesis.js'
import { burnAmount, offerAt, rulesAt } from './foundationRules.js'
import { accountsAt, indexHoldings, residentAt } from './foundationRead.js'
import { gameReceipt } from './foundationReceipt.js'
import { varaAddress } from './identity.js'
import { amount } from './registry.js'
import { worldPoint } from './worldGrid.js'
import { objectKey, worldKey } from './protocol.js'
import { VARA_LOCAL } from './config.js'
import { point } from './foundationWire.js'
import {
  allCells,
  mapAbi,
  tileReader,
  territoryAt,
  type Cell,
  type Viewport,
} from './foundationTiles.js'

type Offer = [number, string, string, number, number]
type Holding = [number, number, number, number, boolean]
type Status = [number, number, number, number, string, number[], [number, number[], string] | null]
export type OrderKey = { role: 3 | 4 | 5; nonce: bigint }
const zero = '0x' + '00'.repeat(32)

export async function paymentAt(s: Snapshot, key: OrderKey) {
  const { receipt, purchase, pending, terms } = await gameReceipt(s, key.role, key.nonce)
  // A timeout while waiting for Resident has no escrow order yet. Show the
  // original request until its deadline. Only Recovery.Close may drain it.
  if (!receipt) {
    if (key.role !== 5 || !pending) return
    const [, [action, , , ruleVersion, releaseAt]] = pending as [
      string,
      [number, number, number, number, number, number],
    ]
    if (action !== 2) return
    return {
      action,
      state: 1,
      round: 0,
      ids: [] as number[],
      paid: '0',
      refund: '0',
      ruleVersion,
      nonce: String(key.nonce),
      releaseAt,
      purchase: undefined,
    }
  }
  const [action, state, round, ids, paid, refund, ruleVersion] = receipt
  return {
    action,
    state,
    round,
    ids: ids.map(Number),
    arrivedOnly: action === 24 && state === 0 && !!terms?.[5] && !!terms[4].length,
    purchase: purchase && {
      ...purchase,
      fare: amount(purchase.fare),
      unit: amount(purchase.unit),
    },
    paid: amount(BigInt(paid)),
    refund: amount(BigInt(refund)),
    ruleVersion,
    nonce: String(key.nonce),
  }
}
export async function protectionAt(s: Snapshot, id: number) {
  const [revision, guard, change, ready] = (await s.read(
    3,
    'Residents.Protection',
    '(u64,Option<(H256,u32)>,Option<(H256,u32,u32,u32)>,Option<u32>)',
    s.encode('u64', id),
  )) as [number, [string, number] | null, [string, number, number, number] | null, number | null]
  return { revision: BigInt(revision), guard, change, ready }
}
export async function mapPage(s: Snapshot, start: number) {
  const { centers, count } = await territoryAt(s)
  const rows = await allCells(s, centers, count)
  return withTitles(s, rows.filter(([k]) => k >= start).slice(0, 256))
}

async function withTitles(s: Snapshot, rows: Cell[]) {
  if (!rows.length) return []
  const changes = (await s.read(
    5,
    'Estate.Overlay',
    'Vec<(Option<(u64,bool,u64,u64,u64,u8,u64,u64)>,Option<[u32;2]>)>',
    s.encode(
      'Vec<(i32,i32)>',
      rows.map(([id]) => point(id)),
    ),
  )) as [[number, boolean, number, ...number[]] | null, [number, number] | null][]
  if (changes.length !== rows.length) throw Error('WORLD_PAGE')
  const holdings: Holding[] = changes.map(([title, stock], i) => [
    title?.[0] ?? 0,
    title?.[2] ?? 0,
    ...(stock ?? rows[i]![5]),
    title?.[1] ?? false,
  ])
  const wallet = async (id: number) => {
    if (!id) return
    const who = (await s.read(3, 'Residents.Account', 'Option<H256>', s.encode('u64', id))) as
      | string
      | null
    if (!who || who === zero) throw Error('WORLD_HOLDER')
    return who
  }
  const plots = await Promise.all(
    rows.map(async ([id, found, elevation, until, round, initial, mask], i) => {
      const title = holdings[i]
      if (!title) throw Error('WORLD_STOCK_PENDING')
      const [holder, revision, wood, ore, prepared] = title
      if (wood > initial[0] || ore > initial[1]) throw Error('WORLD_STOCK')
      const [owner, discoverer] = await Promise.all([wallet(holder), wallet(found)])
      return {
        id,
        ...worldPoint(id),
        owner,
        ownerSerial: holder || undefined,
        discoverer,
        discovererSerial: found || undefined,
        elevation,
        until,
        round,
        initial,
        mask,
        revision,
        wood,
        ore,
        prepared,
      }
    }),
  )
  indexHoldings(
    s,
    rows.map(([id], i) => [id, holdings[i]!]),
  )
  return plots
}
async function plotsAt(s: Snapshot, count: number, centers: number[]) {
  const cells = await allCells(s, centers, count)
  const plots: Awaited<ReturnType<typeof withTitles>> = []
  for (let i = 0; i < cells.length; i += 256)
    plots.push(...(await withTitles(s, cells.slice(i, i + 256))))
  return plots
}
function offer([serial, from, to, ticket, expires]: Offer) {
  return {
    serial,
    from: varaAddress(from),
    target: varaAddress(to),
    ticket,
    expires,
  }
}
export function mapReader(client: Foundation) {
  let cached: { version: string; plots: Awaited<ReturnType<typeof plotsAt>> } | undefined
  const load = tileReader()
  return async function readMap(s: Snapshot, recent?: OrderKey, view?: Viewport | 'all') {
    if (client.world !== s.world) throw Error('WORLD_BINDING')
    const holder = s.owner.slice(2)
    const token = s.owner === zero ? 0 : Number(await s.read(3, 'Residents.TokenOf', 'u64', holder))
    if (!Number.isSafeInteger(token) || token < 0) throw Error('WORLD_ID')
    const [
      territory,
      generated,
      totals,
      population,
      schedule,
      accounts,
      status,
      record,
      protection,
      latest,
      counts,
    ] = await Promise.all([
      territoryAt(s),
      s.read(4, 'GeographyView.Generated', '[u64;2]') as Promise<[number, number]>,
      s.read(5, 'Estate.Totals', '(u64,u64,u64,[u64;2])') as Promise<
        [number, number, number, [number, number]]
      >,
      s.read(3, 'Residents.Census', 'u64') as Promise<number>,
      rulesAt(s),
      accountsAt(s).catch(() => undefined),
      s.read(
        4,
        'Rounds.Status',
        '(u32,u32,u32,u64,u128,Vec<(i32,i32)>,Option<(u32,Vec<(i32,i32)>,u128)>)',
        s.encode('u64', token),
      ) as Promise<Status>,
      token ? residentAt(s, token) : null,
      token ? protectionAt(s, token) : undefined,
      recent ? paymentAt(s, recent) : undefined,
      s.read(5, 'Estate.Inventory', '(u64,u64,u64)', s.encode('u64', token)) as Promise<
        [number, number, number]
      >,
    ])
    const { side, active: cap, count, habitable, centers } = territory
    const [delivered, sales, , confirmed] = totals
    const { origins: originPopulation, nextRuleBlock, rules, handovers, surveyLimit } = schedule
    const [revision, minted, current, inbox, ttl] = handovers
    const { window, observation, grace } = rules
    const [block, round, deadline, revealed, , pending, last] = status
    const [, wood, ore] = counts
    if (count !== delivered || revealed !== count) throw Error('WORLD_STOCK_PENDING')
    // Same checkpoint on both programs. Bounds match Land's per-cell validation.
    if (
      generated.length !== 2 ||
      confirmed.length !== 2 ||
      generated.some((n, i) => !Number.isSafeInteger(n) || n < 0 || n !== confirmed[i]) ||
      generated[0] > count * 33 ||
      generated[1] > count * 20
    )
      throw Error('WORLD_STOCK')
    if (
      !centers.length ||
      centers.length > 9 ||
      originPopulation.length !== centers.length ||
      originPopulation.reduce((n, m) => n + m, 0) !== population ||
      side < 256 ||
      (nextRuleBlock !== null && nextRuleBlock <= block)
    )
      throw Error('WORLD_RULES')
    if (token && (!record || record.controller[0] !== s.owner || record.birth[3][0] !== token))
      throw Error('WORLD_RESIDENT')
    const world = worldKey(VARA_LOCAL, client.registry)
    const outgoing = current ? await offerAt(s, current[0], BigInt(current[3])) : undefined
    const protocol = {
      world,
      schema: 1,
      metres: 16,
      initialSide: 256,
      cap,
      grid: 2,
      terrain: 8,
      catalog: 2,
      models: 24,
      rules,
    } as const
    function profile(r: NonNullable<typeof record>) {
      const [signer, program, birthProgram, [, tile, height, time, message, name, model, gender]] =
        r.birth
      return {
        serial: token,
        tile: Number(tile),
        height,
        time: Number(time),
        message,
        name,
        model,
        gender,
        birthAddress: varaAddress(signer),
        birthSigner: signer,
        program,
        birthProgram,
        owner: s.owner,
        genesis: VARA_LOCAL,
        collection: birthProgram,
        residentId: objectKey(world, 'resident', token),
        controllerVersion: BigInt(r.controller[1]),
      }
    }
    let plots: Awaited<ReturnType<typeof plotsAt>>
    let viewport
    if (view !== 'all') {
      const center = worldPoint(Number(record?.position[0] ?? centers[0]))
      const frame = await load(s, block, count, cap, view ?? { ...center, radius: 32 })
      viewport = frame.viewport
      plots = []
      for (let i = 0; i < frame.tiles.length; i += 64) {
        const batch = frame.tiles.slice(i, i + 64)
        plots.push(
          ...(await withTitles(
            s,
            batch.map(([cell]) => cell),
          )),
        )
      }
    } else {
      const key = s.at
      if (cached?.version !== key)
        cached = { version: key, plots: await plotsAt(s, count, centers) }
      plots = cached.plots
    }
    const prices = (value: bigint | undefined, n: number) =>
      value === undefined ? [] : Array.from({ length: n + 1 }, (_, i) => amount(BigInt(i) * value))
    return {
      at: s.at,
      program: client.registry,
      deployment: mapAbi,
      capabilities: {
        ...rules.capabilities,
        climate: true,
        neighbors: true,
        roundStatus: true,
        purchaseReceipt: true,
        reason: rules.capabilities.governance ? undefined : 'WORLD_RULES',
      },
      worldVersion: protocol.terrain,
      schema: protocol.schema,
      protocol,
      block,
      round,
      deadline,
      pending,
      last,
      sales,
      burn: accounts && amount(accounts.ledgers.reduce((n, ledger) => n + ledger.locked, 0n)),
      owner: s.owner === zero ? undefined : s.owner,
      transfers: {
        revision,
        minted,
        ttl,
        outgoing: current ? offer(current) : undefined,
        incoming: inbox.map(offer),
      },
      person: record ? profile(record) : undefined,
      position: record
        ? {
            id: Number(record.position[0]),
            revision: Number(record.position[1]),
            updated: record.position[2],
          }
        : undefined,
      protection,
      latest,
      lifecycle: undefined,
      population,
      originPopulation,
      habitable,
      centers,
      side,
      active: cap,
      revealed: count,
      generated: { wood: generated[0], ore: generated[1] },
      viewport,
      cap,
      plots,
      wood,
      ore,
      developer: client.project,
      window,
      observation,
      grace,
      surveyTiming: deadline ? {
        firstSample: deadline + 1,
        lastSample: deadline + observation,
        revealBlock: deadline + observation + 1,
        expiryBlock: deadline + observation + 1 + grace,
      } : null,
      nextRuleBlock,
      batch: rules.batch,
      priority: rules.priority,
      limits: rules.limits,
      surveyAvailable: available(rules.limits, block, deadline, pending.length > 0),
      surveyLimit,
      buyTotals: prices(rules.buy, rules.batch),
      exploreTotals: prices(rules.explore, surveyLimit),
      birthFee: amount(rules.birth),
      birthShare: burnAmount(rules.birth, rules.birthBurnBps),
      handoverFee: amount(outgoing?.escrow ?? rules.transfer),
      handoverShare: outgoing ? outgoing.share : burnAmount(rules.transfer, rules.transferBurnBps),
    } satisfies GenesisSnapshot & {
      viewport: typeof viewport
      observation: number
      grace: number
      surveyTiming: { firstSample: number; lastSample: number; revealBlock: number; expiryBlock: number } | null
      revealed: number
      limits: LimitStatus
      surveyAvailable: number
      capabilities: Record<string, boolean | string | undefined>
    }
  }
}
