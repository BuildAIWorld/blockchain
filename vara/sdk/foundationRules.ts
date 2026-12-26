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
  return {
    version: row[1],
    escrow,
    share: burnAmount(escrow, row[1] === 1 && escrow === unit ? 5000 : undefined),
  }
}

export async function rulesAt(s: Snapshot) {
  const [
    [version, window, nextRuleBlock],
    [fee, origins],
    handoverFee,
    manifest,
    limits,
    handovers,
  ] = await Promise.all([
    s.read(4, 'Rounds.RoundTerms', '(u32,u32,Option<u32>)') as Promise<
      [number, number, number | null]
    >,
    s.read(3, 'Residents.BirthRules', '(u128,Vec<u64>)') as Promise<[Price, number[]]>,
    s.read(3, 'Residents.HandoverFee', 'u128') as Promise<Price>,
    s.read(4, 'WorldMobility.TravelManifest', '(u16,u16,u8,u16,u128,[u8;9])') as Promise<
      [number, number, number, number, Price, string]
    >,
    s.read(4, 'WorldExploration.SurveyLimits', '(u16,u8,u8,u8)') as Promise<
      [number, number, number, number]
    >,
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
  const [terrain, tariff, mode, steps, base, weights] = manifest
  const travel = price(base)
  if (
    ![version, window, ttl, ...(nextRuleBlock === null ? [] : [nextRuleBlock])].every(
      (n) => Number.isSafeInteger(n) && n > 0 && n <= 0xffffffff,
    ) ||
    limits[0] !== 2 ||
    surveyLimit !== 10 ||
    limits[2] !== 32 ||
    players !== 8 ||
    terrain !== 4 ||
    tariff !== 1 ||
    mode !== 1 ||
    steps !== 256 ||
    weights !== '0x0a0f1e321e3250050f' ||
    travel % 10n !== 0n
  )
    throw Error('WORLD_RULES')
  // Settlement exports ScheduleRules, not a ledger getter. Only the pinned
  // genesis schedule has known splits, survey and sale prices and windows.
  const initial =
    version === 1 &&
    window === 8 &&
    ttl === 600 &&
    birth === unit &&
    transfer === unit &&
    travel === 100_000_000n
  const rules = {
    version,
    explore: initial ? unit / 100n : undefined,
    buy: initial ? unit : undefined,
    birth,
    transfer,
    travel,
    exploreBurnBps: initial ? 10000 : undefined,
    buyBurnBps: initial ? 5000 : undefined,
    birthBurnBps: initial ? 5000 : undefined,
    transferBurnBps: initial ? 5000 : undefined,
    travelBurnBps: initial ? 10000 : undefined,
    priority: initial ? 200 : undefined,
    speechCooldown: initial && nextRuleBlock === null ? 5 : undefined,
    speechProofTtl: initial && nextRuleBlock === null ? 120 : undefined,
    window,
    batch: 4,
    players,
    ttl,
  } as const
  return { rules, origins, nextRuleBlock, handovers, surveyLimit }
}
export type GameRules = Awaited<ReturnType<typeof rulesAt>>['rules']
