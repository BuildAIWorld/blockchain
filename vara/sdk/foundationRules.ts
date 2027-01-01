import { validSurvey } from './foundationWire.js'
import { limitStatus } from './foundationLimits.js'
import type { Snapshot } from './foundation.js'
import { amount, unit } from './registry.js'

type Offer = [number, string, string, number, number]
type Price = string | number | bigint
function price(raw: Price) {
  if (
    (typeof raw === 'number' && !Number.isSafeInteger(raw)) ||
    (typeof raw === 'string' && !/^(?:0x[\da-f]+|\d+)$/i.test(raw)) ||
    !['string', 'number', 'bigint'].includes(typeof raw)
  )
    throw Error('WORLD_RULES')
  const n = BigInt(raw)
  if (n < 0n || n > 1_000_000n * unit) throw Error('WORLD_RULES')
  return n
}

type Five<T> = [T, T, T, T, T]
type RecordData = [number, number, string, string, Five<Price>, Five<number>, [...Five<number>, number, number]]
const recordType =
  '(u32,u32,H256,H256,(u128,u128,u128,u128,u128),(u16,u16,u16,u16,u16),(u32,u32,u32,u32,u32,u32,u32))'
const positive = (n: number) => Number.isSafeInteger(n) && n > 0 && n <= 0xffffffff
function decode(data: unknown) {
  if (!Array.isArray(data) || data.length !== 7) return
  const [version, start, proposal, digest, prices, burns, windows] = data as RecordData
  if (
    !positive(version) ||
    !(start === 0 || positive(start)) ||
    ![proposal, digest].every(
      (x) => /^0x[0-9a-f]{64}$/.test(x) && (BigInt(x) === 0n) === (version === 1),
    ) ||
    (version === 1) !== (start === 0) ||
    !Array.isArray(windows) || windows.length !== 7 ||
    !validSurvey([windows[1], windows[5], windows[6]]) ||
    ![prices, burns].every((a) => Array.isArray(a) && a.length === 5) ||
    !burns.every((n) => Number.isInteger(n) && n >= 0 && n <= 10000) ||
    !windows.every(positive)
  )
    return
  const amounts = prices.map(price) as Five<bigint>
  if (amounts[4] % 10n) return
  const key = JSON.stringify([
    version,
    start,
    proposal,
    digest,
    amounts.map(String),
    burns,
    windows,
  ])
  return { version, start, proposal, digest, amounts, burns, windows, key }
}
export async function ruleByVersion(s: Snapshot, role: 3 | 4 | 5, version: number) {
  if (!positive(version)) return
  const data = decode(
    await s.read(
      role,
      'Settlement.RuleByVersion',
      'Option<' + recordType + '>',
      s.encode('u32', version),
    ),
  )
  return data?.version === version ? data : undefined
}
export async function ruleStatus(s: Snapshot, role: 3 | 4 | 5) {
  const [raw, next] = (await s.read(
    role,
    'Settlement.RuleStatus',
    '(' + recordType + ',Option<u32>)',
  )) as [unknown, number | null]
  const data = decode(raw)
  if (!data || (next !== null && (!positive(next) || next <= data.start))) return
  return { ...data, next }
}

export function burnAmount(value: bigint, bps?: number) {
  return bps === undefined ? undefined : amount((value * BigInt(bps)) / 10_000n)
}

export async function offerAt(s: Snapshot, serial: number, ticket: bigint) {
  const row = (await s.read(
    3,
    'Residents.OfferTerms',
    'Option<(u64,u32,u128)>',
    s.encode('u64', serial),
  )) as [Price, number, Price] | null
  if (!row || BigInt(row[0]) !== ticket || !Number.isSafeInteger(row[1]) || row[1] < 1)
    throw Error('WORLD_QUOTE_CHANGED')
  const escrow = price(row[2])
  const original = await ruleByVersion(s, 3, row[1]).catch(() => undefined)
  return {
    version: row[1],
    escrow,
    share: burnAmount(escrow, original?.amounts[3] === escrow ? original.burns[3] : undefined),
  }
}

export async function rulesAt(s: Snapshot) {
  const [
    [version, window, observation, grace, nextRuleBlock],
    [fee, origins],
    handoverFee,
    manifest,
    limits,
    capacity,
    handovers,
  ] = await Promise.all([
    s.read(4, 'Rounds.RoundTerms', '(u32,u32,u32,u32,Option<u32>)') as Promise<
      [number, number, number, number, number | null]
    >,
    s.read(3, 'Residents.BirthRules', '(u128,Vec<u64>)') as Promise<[Price, number[]]>,
    s.read(3, 'Residents.HandoverFee', 'u128') as Promise<Price>,
    s.read(4, 'WorldMobility.TravelManifest', '(u16,u16,u8,u16,u128,[u8;9])') as Promise<
      [number, number, number, number, Price, string]
    >,
    s.read(4, 'WorldExploration.SurveyLimits', '(u16,u8,u8,u8)') as Promise<
      [number, number, number, number]
    >,
    limitStatus(s),
    s.read(
      3,
      'Residents.Handovers',
      '(u64,bool,Option<(u64,H256,H256,u64,u32)>,Vec<(u64,H256,H256,u64,u32)>,u32)',
      s.owner.slice(2),
    ) as Promise<[number, boolean, Offer | null, Offer[], number]>,
  ])
  const [, surveyLimit, , players] = limits
  const ttl = handovers[4]
  const birth = price(fee)
  const transfer = price(handoverFee)
  const [travelVersion, tariff, mode, steps, base, weights] = manifest
  const travel = price(base)
  if (
    !validSurvey([window, observation, grace]) ||
    ![version, window, ttl, ...(nextRuleBlock === null ? [] : [nextRuleBlock])].every(
      (n) => Number.isSafeInteger(n) && n > 0 && n <= 0xffffffff,
    ) ||
    limits[0] !== 3 ||
    surveyLimit !== capacity.round.values.survey ||
    limits[2] !== capacity.round.values.entries ||
    players !== capacity.round.values.players ||
    travelVersion !== 6 ||
    tariff !== 1 ||
    mode !== 1 ||
    steps !== capacity.current.values.steps ||
    weights !== '0x0a0f1e321e3250050f' ||
    travel % 10n !== 0n
  )
    throw Error('WORLD_RULES')
  const [resident, world, land, speech] = await Promise.all([
    ruleStatus(s, 3).catch(() => undefined),
    ruleStatus(s, 4).catch(() => undefined),
    ruleStatus(s, 5).catch(() => undefined),
    s.read(6, 'Conversation.Windows', '(u32,u32)').catch(() => undefined) as Promise<
      [number, number] | undefined
    >,
  ])
  const round =
    world?.version === version && world.windows[1] === window &&
    world.windows[5] === observation && world.windows[6] === grace && world.next === nextRuleBlock
      ? world
      : undefined
  const local =
    resident?.version === version && (!world || world.key === resident.key) ? resident : undefined
  const canBirth = local?.amounts[2] === birth
  const canTransfer = local?.amounts[3] === transfer && local.windows[2] === ttl
  const movement = round && round.amounts[4] === travel ? round : undefined
  const sale =
    movement && movement.key === land?.key && movement.next === land.next ? movement : undefined
  const talking = speech?.length === 2 && speech.every(positive) ? speech : undefined
  const rules = {
    version,
    digest: round?.digest,
    start: round?.start,
    explore: movement?.amounts[0],
    buy: sale?.amounts[1],
    birth,
    transfer,
    travel,
    exploreBurnBps: movement?.burns[0],
    buyBurnBps: sale?.burns[1],
    birthBurnBps: canBirth ? local.burns[2] : undefined,
    transferBurnBps: canTransfer ? local.burns[3] : undefined,
    travelBurnBps: movement?.burns[4],
    priority: sale?.windows[0],
    speechCooldown: talking?.[0],
    speechProofTtl: talking?.[1],
    capabilities: {
      birth: canBirth,
      handover: canTransfer,
      travel: !!movement,
      explore: !!movement,
      buy: !!sale,
      say: !!talking,
      governance:
        canBirth && canTransfer && !!sale && local?.key === sale.key && local.next === sale.next,
    },
    ledgers: { resident, world, land },
    window,
    observation,
    grace,
    stepLimit: steps,
    limits: capacity,
    batch: capacity.current.values.buy,
    players,
    ttl,
  } as const
  return { rules, origins, nextRuleBlock, handovers, surveyLimit }
}
export type GameRules = Awaited<ReturnType<typeof rulesAt>>['rules']
