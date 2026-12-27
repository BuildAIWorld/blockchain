// DEV only. Separate reads for the resolution, registry delivery and issuer grant.
import { blake2AsHex } from '@polkadot/util-crypto'
import { u8aToHex, hexToU8a, stringToU8a } from '@polkadot/util'
import { amount, type Registry } from './registry.js'
import { connectReader } from './transactions.js'
import { account, finance, transfers, verifyPure } from './councilFinance.js'
import { councilSession } from './council.js'
import { buildPlan, gearPlan } from './councilPlan.js'
import { readInclusion, landResult, orderResult } from './councilRead.js'
import type { CouncilClient, Change, Motion, Pin, Point, World } from './councilTypes.js'
import { worldId, worldPoint } from './worldGrid.js'
import { openFoundation, type Snapshot, type Foundation } from './foundation.js'
import { decodeLimits } from './councilLimits.js'
import { available, limitVersion } from './foundationLimits.js'
import { accountsAt, conditionsAt, councilAt, motionAt } from './foundationRead.js'
import { orderAt } from './foundationReceipt.js'
import { deployedCode } from './foundationHeaders.js'
import { burnAt, hash as proposalHash, votesAt } from './councilManagement.js'
import { decodeAir, decodeSky } from './climate.js'
import { compareRules, roundsStatus } from './councilRules.js'
import { rulesAt } from './foundationRules.js'
import type { Explorer } from './councilExplorerTypes.js'
import { explorer } from './councilExplorer.js'
import { VARA_LOCAL } from './config.js'

const empty = '0x' + '00'.repeat(32)
const choice =
  '((H256,H256,H256),u64,u8,H256,(H256,H256,H256,(u32,u32,u32),[u64;2],u64,bool,bool),(u32,u32),(H256,u32),H256,u32,u8,u32,u32,u32,u32)'
function valid(ok: unknown): asserts ok {
  if (!ok) throw Error('COUNCIL_BINDING')
}
function sequence(id: number) {
  valid(Number.isSafeInteger(id) && id > 0)
  return id
}
export function verifyCouncil(reg: Registry, pin: Pin, client: Foundation) {
  const { root } = pin
  valid(
    pin.deployment === 31 &&
      pin.abi === 31 &&
      pin.network === VARA_LOCAL &&
      root.address === client.registry &&
      root.origin === client.world &&
      client.project === root.project,
  )
  const managed = Boolean(client.charter)
  valid(
    Boolean(root.charter) === managed &&
      root.code === pin.codes[0] &&
      pin.birth === client.peers[3] &&
      client.peers.length === deployedCode.length &&
      (managed ? [10, 11].includes(pin.codes.length) : pin.codes.length === 7) &&
      deployedCode.every((p, i) =>
        i < pin.codes.length
          ? p.codeId === pin.codes[i] &&
            /^0x[0-9a-f]{64}$/.test(client.peers[i] ?? '') &&
            client.peers[i] !== empty
          : client.peers[i] === empty,
      ),
  )
  if (!managed) return
  valid(
    client.charter &&
      root.charter.founder === client.charter[0] &&
      JSON.stringify(root.charter.committee) === JSON.stringify(client.charter[1]) &&
      root.charter.bond[0] === client.peers[8] &&
      root.charter.bond[1] === pin.codes[8] &&
      pin.workshopCode === pin.codes[9],
  )
  valid(pin.manifest === blake2AsHex('M004/Workshop/1'))
  verifyPure(reg, pin)
}
export function councilViews(client: Foundation, reg: Registry, pin: Pin) {
  const { api } = reg
  const store = new Map<string, Snapshot>()
  async function frame(at?: string) {
    if (at && store.has(at)) return store.get(at)!
    const s = await client.snapshot(at)
    store.set(s.at, s)
    if (store.size > 8) store.delete(store.keys().next().value!)
    return s
  }
  async function change(at: string, id: number): Promise<Change | null> {
    const s = await frame(at)
    const row = (await s.read(
      7,
      'Offices.Change',
      'Option<(u8,H256,H256,u32,bool,u32,u32,u8,u32)>',
      s.encode('u64', sequence(id)),
    )) as [number, string, string, number, boolean, number, number, number, number] | null
    if (!row) return null
    const [role, from, to, epoch, resign, ready, until, result, block] = row
    return { id, role, from, to, epoch, resign, ready, until, result, at: block }
  }
  async function motion(at: string, id: number): Promise<Motion | null> {
    const s = await frame(at)
    const record = await motionAt(s, sequence(id))
    if (!record) return null
    const authority = await councilAt(s)
    valid(authority)
    const { digest, bytes: body } = record
    const [
      action,
      manifest,
      techEpoch,
      stage,
      until,
      ready,
      technical,
      approvals,
      votes,
      executed,
    ] = record.motion as [
      number,
      string,
      number,
      number,
      number,
      number,
      string | null,
      string[],
      unknown[],
      number,
    ]
    const prefix = stringToU8a('MAW/Gov/v2')
    const args = api
      .createType(choice, hexToU8a(body).slice(prefix.length))
      .toJSON() as unknown as { 6: [string, number]; 7: string }
    const shop = s.peers[9]!,
      code = pin.workshopCode,
      opened = until - client.timing[1]
    const expected = [
      [pin.network, client.registry, s.peers[7]],
      id,
      action,
      manifest,
      [code, client.world, shop, [10, 1, 1], [2, 0], 2, true, false],
      [1, 1],
      args[6],
      args[7],
      techEpoch,
      stage,
      opened,
      until,
      client.timing[0],
      client.timing[2],
    ]
    valid(body === u8aToHex(prefix) + s.encode(choice, expected))
    const { mandate, technical: tech, leader } = authority
    const stale =
      !executed &&
      (stage !== mandate[5] ||
        (stage === 1 && (args[6][0] !== leader?.[0] || args[6][1] !== leader?.[1])) ||
        (action !== 2 && (tech[1] !== techEpoch || tech[0] !== args[7])) ||
        (action === 1 && opened < mandate[6]))
    return {
      id,
      digest,
      body,
      action,
      limits: action === 4 ? decodeLimits(manifest) : undefined,
      manifest,
      code,
      shop,
      opened,
      techEpoch,
      g1Epoch: args[6][1],
      stage,
      until,
      ready,
      technical,
      approvals,
      votes: votes.length,
      executed,
      stale,
    }
  }
  async function governance(s: Snapshot) {
    const row = await councilAt(s)
    valid(row)
    const { mandate, technical, leader, registration, issuer } = row
    const offices = [technical, leader].flatMap((r, i) =>
      r
        ? [
            {
              role: i + 1,
              holder: r[0],
              epoch: r[1],
              pending: r[2] === null ? null : Number(r[2]),
              latest: Number(r[3]),
            },
          ]
        : [],
    )
    const latest = Number(row.latest[0]),
      latestChange = offices[0]!.latest
    const missing: number[] = []
    async function page<T>(
      n: number,
      load: (at: string, id: number) => Promise<T | null>,
      extra: number[] = [],
    ) {
      const ids = new Set([...Array.from({ length: Math.min(n, 5) }, (_, i) => n - i), ...extra])
      const rows = await Promise.all(
        [...ids].map(async (id) => {
          const value = await load(s.at, id).catch(() => null)
          if (!value) missing.push(id)
          return value
        }),
      )
      return rows.filter((r): r is NonNullable<typeof r> => r !== null)
    }
    const [motions, changes, ballots, terms, nominee] = await Promise.all([
      page(latest, motion),
      page(
        latestChange,
        change,
        offices.flatMap((o) => (o.pending ? [o.pending] : [])),
      ),
      votesAt(s, mandate[5], mandate[8]),
      s.read(8, 'Stake.Terms', '(u32,u128)') as Promise<[number, string]>,
      s.read(7, 'Review.Nomination', 'Option<(H256,u32)>') as Promise<[string, number] | null>,
    ])
    valid(terms[0] === client.timing[4] && BigInt(terms[1]) === BigInt(client.timing[5]))
    if (latest && motions[0]?.id === latest) valid(motions[0].digest === row.latest[1])
    if (issuer)
      valid(JSON.stringify(issuer[0]) === JSON.stringify([s.peers[9], [10, 1, 1], [2, 0], 2]))
    return {
      voting: {
        term: client.timing[3],
        round: mandate[8],
        notice: client.timing[0],
        hold: terms[0],
        bond: amount(BigInt(terms[1])),
        votes: ballots.map(([token, wallet, version, at]) => ({
          token: BigInt(token).toString(),
          wallet,
          version: BigInt(version).toString(),
          at,
        })),
        nominee,
      },
      stage: mandate[5],
      delivery: mandate[6],
      approved: mandate[7],
      offices,
      latest,
      latestDigest: row.latest[1],
      latestChange,
      workshop: s.peers[9]!,
      bound: true,
      revoked: registration[0]?.[2] === 2 || !!issuer?.[4],
      activated: issuer?.[3] ?? 0,
      stopped: issuer?.[4] ?? 0,
      motions,
      changes,
      missing,
    }
  }
  async function treasury(s: Snapshot): Promise<World['vault']> {
    if (s.peers[10] === empty) return undefined
    const [finance, ...values] = (await s.read(
      10,
      'Vault.Summary',
      '(H256,u128,u128,u128,u128,u128,u128,u128)',
    )) as [string, string, string, string, string, string, string, string]
    const [received, deposited, locked, pending, withdrawn, available, burned] = values.map(
      BigInt,
    ) as [bigint, bigint, bigint, bigint, bigint, bigint, bigint]
    valid(deposited <= received && received === locked + pending + withdrawn + available)
    return {
      finance,
      received: amount(received),
      deposited: amount(deposited),
      locked: amount(locked),
      pending: amount(pending),
      withdrawn: amount(withdrawn),
      available: amount(available),
      burned: amount(burned),
    }
  }
  async function snapshot(at?: string): Promise<World> {
    const s = await frame(at)
    const hash = s.at
    const [header, territory, population, fees, status, books, nativeFunds, decisions, vault] =
      await Promise.all([
        api.rpc.chain.getHeader(hash),
        s.read(4, 'GeographyView.Territory', '(u32,u64,u32,u64,u64,Vec<u64>)') as Promise<
          [number, number, number, number, number, number[]]
        >,
        s.read(3, 'Residents.Census', 'u64') as Promise<number>,
        rulesAt(s),
        roundsStatus(s),
        accountsAt(s).catch(() => null),
        api
          .at(hash)
          .then((v) => finance(v, pin))
          .catch(() => null),
        client.charter ? governance(s).catch(() => null) : null,
        treasury(s).catch(() => undefined),
      ])
    const { rules, origins, nextRuleBlock } = fees
    const [gear, round, deadline, count] = status
    available(rules.limits, gear, deadline, false)
    const [, capacity, , revealed, , centers] = territory
    valid(
      gear >= client.start &&
        count === revealed &&
        centers.length === 12 &&
        origins.length === 12 &&
        origins.reduce((n, m) => n + m, 0) === population,
    )
    const sum = (
      field: 'received' | 'pending' | 'due' | 'sent' | 'refunded' | 'locked' | 'burned',
    ) => amount(books!.ledgers.reduce((n, l) => n + l[field], 0n))
    return {
      hash,
      native: header.number.toNumber(),
      gear,
      round,
      deadline,
      count,
      limits: rules.limits,
      limitNotice: Math.max(client.timing[0] + 1, client.timing[6]),
      capacity,
      cap: capacity,
      initial: 65536,
      population,
      origins: centers.map((id, i) => ({ ...worldPoint(id), residents: origins[i]! })),
      capabilities: {
        management: !!client.charter && !!decisions,
        scheduleRules: !!client.charter && rules.capabilities.governance && !nextRuleBlock,
        reason: !client.charter
          ? 'READ_ONLY_WORLD'
          : !rules.capabilities.governance
            ? 'WORLD_RULES'
            : undefined,
      },
      rules: {
        notice: client.timing[6],
        digest: rules.digest,
        burns: rules.capabilities.governance ? rules.ledgers.world?.burns : undefined,
        windows: rules.capabilities.governance ? rules.ledgers.world?.windows : undefined,
        actualSpeech:
          rules.speechCooldown && rules.speechProofTtl
            ? ([rules.speechCooldown, rules.speechProofTtl] as [number, number])
            : undefined,
        version: rules.version,
        buy: rules.buy === undefined ? '' : amount(rules.buy),
        birth: amount(rules.birth),
        transfer: amount(rules.transfer),
        explore: rules.explore === undefined ? '' : amount(rules.explore),
        travel: amount(rules.travel),
        window: rules.window,
        next: nextRuleBlock,
      },
      funds: books && {
        received: sum('received'),
        pending: sum('pending'),
        due: sum('due'),
        projectSent: sum('sent'),
        refundSent: sum('refunded'),
        locked: sum('locked'),
        verifiedBurn: sum('burned'),
      },
      vault,
      finance: nativeFunds,
      governance: decisions,
    }
  }
  async function land(at: string, center: Point, round: number) {
    const s = await frame(at)
    const { x, z } = center,
      plot = worldId(x, z),
      cx = Math.floor(x / 64),
      cz = Math.floor(z / 64)
    valid(Number.isInteger(round) && round >= 0 && round <= 0xffffffff)
    const rows = (await s.read(
      4,
      'WorldAtlas.Chunk',
      'Option<Vec<u64>>',
      s.encode('(i32,i32)', [cx, cz]),
    )) as number[] | null
    valid(rows)
    const journal = round
      ? ((await s.read(
          4,
          'WorldAtlas.ClosedRound',
          'Option<(u32,u32,u32,Vec<(u64,H256,u128)>,Option<(H256,u32)>)>',
          s.encode('u32', round),
        )) as Parameters<typeof landResult>[5])
      : null
    return landResult(center, plot, cx, cz, rows, journal)
  }
  async function order(at: string, payer: string, nonce: string, ledger?: 3 | 4 | 5) {
    valid(ledger === undefined || ledger === 3 || ledger === 4 || ledger === 5)
    const row = await orderAt(reg, await frame(at), account(payer), nonce, ledger)
    if (!row) return null
    return {
      ...(await orderResult(reg, at, row)),
      ledger: client.peers.indexOf(row.program),
      version: row.business.ruleVersion,
    }
  }
  return {
    ...explorer(client),
    async observation(at: string, point: Point) {
      const site = await conditionsAt(await frame(at), worldId(point.x, point.z))
      if (!site.local) return null
      const sky = decodeSky(site.sky)
      const air = decodeAir(site.local[4])
      return {
        time: sky.local,
        day: sky.day,
        temperature: air.temperatureDeciC / 10,
        cloud: air.cloud / 100,
        code: air.code,
      }
    },
    async burnOrder(at: string, proposal: string) {
      const row = await burnAt(await frame(at), proposalHash(proposal))
      if (!row) return null
      const [value, created, execute, closed, status] = row
      valid(status >= 1 && status <= 4 && execute >= created)
      return { amount: amount(BigInt(value)), created, execute, closed, status }
    },
    snapshot,
    change,
    motion,
    land,
    order,
    async ruleComparison(at: string, version: number) {
      valid(/^0x[0-9a-f]{64}$/.test(at))
      const s = await frame(at)
      valid(s.at === at)
      return compareRules(s, version)
    },
    limitVersion: async (at: string, id: number) => limitVersion(await frame(at), id),
    inclusion: readInclusion(reg),
    transfers: async (at: string, end: number) => transfers(reg, pin, (await frame(at)).at, end),
  }
}
export async function open(
  source: import('./councilTypes.js').CouncilPin,
): Promise<CouncilClient & Explorer> {
  const site = globalThis.location.origin
  if (!['http://127.0.0.1:4178', 'http://127.0.0.1:5178'].includes(site)) throw Error('LOCAL_ONLY')
  const pin = structuredClone(source) as Pin
  const reader = await connectReader({ network: 'vara', genesis: pin.network }, pin.root.address)
  const reg = reader.registry
  try {
    valid((await reg.api.rpc.chain.getBlockHash(1)).toHex() === pin.block)
    const client = await openFoundation(reg, { registry: pin.root.address, world: pin.root.origin })
    return bindCouncil(site, pin, reg, client)
  } catch (error) {
    reader.close()
    throw error
  }
}

export function bindCouncil(site: string, pin: Pin, reg: Registry, client: Foundation) {
  verifyCouncil(reg, pin, client)
  const view = councilViews(client, reg, pin)
  if (!client.charter) {
    const unavailable = async (): Promise<never> => {
      throw Error('READ_ONLY_WORLD')
    }
    return {
      ...view,
      close: () => void reg.api.disconnect(),
      extensions: () => [],
      logout: () => {},
      connect: unavailable,
      selectAccount: unavailable,
      login: unavailable,
      preview: unavailable,
      submit: unavailable,
    }
  }
  const session = councilSession(
    site,
    pin,
    reg,
    view,
    (reg, pin, s, who, intent) =>
      buildPlan(reg, pin, s, who, intent, (reg, pin, s, who, intent) =>
        gearPlan(reg, pin, s, who, intent, { client, reader: view }),
      ),
    client,
  )
  return { ...session, catalog: view.catalog, inspect: view.inspect }
}
