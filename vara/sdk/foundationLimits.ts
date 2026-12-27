import type { Snapshot } from './foundation.js'

export type Limits = { survey: number; entries: number; players: number; buy: number; steps: number }
export type LimitSchedule = { parent: number; start: number; values: Limits }
export type LimitVersion = {
  version: number
  scheduled: number
  start: number
  decision: string
  values: Limits
}
export type LimitStatus = {
  hard: Limits
  current: LimitVersion
  next: LimitVersion | null
  round: LimitVersion
  playersUsed: number
  entriesUsed: number
  remaining: number
}
const valuesType = '(u8,u8,u8,u16,u16)'
const versionType = '(u32,u32,u32,H256,' + valuesType + ')'
const statusType =
  '(' + valuesType + ',' + versionType + ',Option<' + versionType + '>,' + versionType + ',u8,u8)'
const u32 = (v: number) => Number.isSafeInteger(v) && v > 0 && v <= 0xffffffff
function valid(ok: unknown): asserts ok {
  if (!ok) throw Error('WORLD_RULES')
}
export function quantities(v: Limits) {
  const out = [v.survey, v.entries, v.players, v.buy, v.steps]
  valid(out.every((x, i) => u32(x) && x <= [20, 64, 8, 1024, 4096][i]!) && v.survey <= v.entries)
  return out
}
function limits(raw: unknown): Limits {
  valid(Array.isArray(raw) && raw.length === 5)
  const [survey, entries, players, buy, steps] = raw
  const values = { survey, entries, players, buy, steps }
  quantities(values)
  return values
}
function record(row: unknown): LimitVersion {
  valid(Array.isArray(row) && row.length === 5)
  const [version, scheduled, start, decision, values] = row
  valid(u32(version) && /^0x[0-9a-f]{64}$/.test(decision))
  valid(
    version === 1
      ? scheduled === 0 && start === 0 && BigInt(decision) === 0n
      : u32(scheduled) && u32(start) && start > scheduled && BigInt(decision) !== 0n,
  )
  return { version, scheduled, start, decision, values: limits(values) }
}

export async function limitVersion(s: Snapshot, id: number) {
  valid(u32(id))
  const raw = await s.read(
    4,
    'WorldExploration.Version',
    'Option<' + versionType + '>',
    s.encode('u32', id),
  )
  if (raw === null) return null
  const value = record(raw)
  valid(value.version === id)
  return value
}

export async function limitStatus(s: Snapshot): Promise<LimitStatus> {
  const raw = await s.read(4, 'WorldExploration.Usage', statusType)
  valid(Array.isArray(raw) && raw.length === 6)
  const [bounds, active, pending, opened, playersUsed, entriesUsed] = raw
  const hard = limits(bounds),
    current = record(active),
    next = pending === null ? null : record(pending),
    round = record(opened)
  valid(quantities(hard).join() === '20,64,8,1024,4096')
  valid(
    round.version === current.version
      ? JSON.stringify(round) === JSON.stringify(current)
      : round.version < current.version && round.start < current.start,
  )
  valid(
    !next ||
      (next.version === current.version + 1 &&
        next.scheduled >= current.start &&
        next.start > current.start),
  )
  valid(
    typeof playersUsed === 'number' &&
      typeof entriesUsed === 'number' &&
      Number.isSafeInteger(playersUsed) &&
      playersUsed >= 0 &&
      playersUsed <= round.values.players &&
      Number.isSafeInteger(entriesUsed) &&
      entriesUsed >= playersUsed &&
      entriesUsed <= Math.min(round.values.entries, playersUsed * round.values.survey),
  )
  return {
    hard,
    current,
    next,
    round,
    playersUsed,
    entriesUsed,
    remaining: round.values.entries - entriesUsed,
  }
}

export function available(s: LimitStatus, now: number, deadline: number, registered: boolean) {
  valid(s.current.start <= now && (!s.next || (s.next.scheduled <= now && now < s.next.start)))
  valid(
    (deadline !== 0) === (s.playersUsed !== 0) &&
      (deadline !== 0 || s.current.version === s.round.version),
  )
  if (registered || (deadline > 0 && now >= deadline) || s.playersUsed >= s.round.values.players)
    return 0
  return Math.min(s.round.values.survey, s.remaining)
}

export function validPriority(bytes: unknown, count: number): bytes is number[] {
  return (
    u32(count) && count <= 1024 && Array.isArray(bytes) &&
    bytes.length === Math.ceil(count / 8) &&
    Array.from(bytes).every((b) => Number.isInteger(b) && b >= 0 && b <= 255) &&
    (count % 8 === 0 || bytes.at(-1)! >> (count % 8) === 0)
  )
}
