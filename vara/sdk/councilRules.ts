import type { Snapshot } from './foundation.js'
import { ruleByVersion, ruleStatus } from './foundationRules.js'
import type { Five, RuleComparison, RuleLedger, RuleVersion } from './councilTypes.js'
import { amount } from './registry.js'

type RecordData = Awaited<ReturnType<typeof ruleByVersion>>
function record(data: RecordData): RuleVersion | null {
  if (!data) return null
  const { version, start, proposal, digest, amounts, burns, windows } = data
  return { version, start, proposal, digest, prices: amounts.map(amount) as Five<string>, burns, windows }
}

async function ledger(s: Snapshot, role: 3 | 4 | 5, version: number): Promise<RuleLedger> {
  const [status, target, previous] = await Promise.all([
    ruleStatus(s, role).catch(() => undefined),
    ruleByVersion(s, role, version).catch(() => undefined),
    version > 1 ? ruleByVersion(s, role, version - 1).catch(() => undefined) : undefined,
  ])
  return {
    name: role === 3 ? 'resident' : role === 4 ? 'world' : 'land',
    current: record(status),
    next: status?.next ?? null,
    target: record(target),
    previous: record(previous),
  }
}

// Compare complete normalized records, including zero values and both identifiers.
function same(left: RuleVersion | null, right: RuleVersion | null) {
  return JSON.stringify(left) === JSON.stringify(right)
}
function consensus(rows: RuleLedger[], field: 'current' | 'target' | 'previous') {
  const first = rows[0]![field]
  return first && rows.every((row) => same(row[field], first)) ? first : null
}

function phase(
  rows: RuleLedger[],
  target: RuleVersion | null,
  gear: number,
): RuleComparison['state'] {
  if (rows.some((row) => !row.target || !row.current)) return 'missing'
  const current = consensus(rows, 'current')
  const next = rows[0]!.next
  if (!target || !current || rows.some((row) => row.next !== next)) return 'conflict'
  if (current.start > gear) return 'conflict'
  if (target.version < current.version)
    return target.start < current.start ? 'historical' : 'conflict'
  if (target.version === current.version)
    return same(current, target) ? 'active' : 'conflict'
  if (
    current.version + 1 !== target.version ||
    next !== target.start ||
    rows.some((row) => row.previous && !same(row.previous, current))
  )
    return 'conflict'
  return gear < target.start ? 'waiting' : 'checking'
}

function differences(previous: RuleVersion, target: RuleVersion) {
  const changes: NonNullable<RuleComparison['changes']> = []
  for (const group of ['prices', 'burns', 'windows'] as const) {
    target[group].forEach((after, index) => {
      const before = previous[group][index]!
      if (before !== after) changes.push({ group, index, before, after })
    })
  }
  return changes
}

function u32(n: unknown): n is number {
  return typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 && n <= 0xffffffff
}

async function speech(s: Snapshot): Promise<[number, number] | null> {
  const pair = await s.read(6, 'Conversation.Windows', '(u32,u32)')
  if (
    !Array.isArray(pair) ||
    pair.length !== 2 ||
    !u32(pair[0]) || !pair[0] ||
    !u32(pair[1]) || !pair[1]
  ) return null
  return [pair[0], pair[1]]
}

export function roundsStatus(s: Snapshot) {
  return s.read(
    4,
    'Rounds.Status',
    '(u32,u32,u32,u64,u128,Vec<(i32,i32)>,Option<(u32,Vec<(i32,i32)>,u128)>)',
    s.encode('u64', 0),
  ) as Promise<[number, number, number, number]>
}

export async function compareRules(s: Snapshot, version: number): Promise<RuleComparison> {
  if (!u32(version) || !version)
    throw Error('RULE_VERSION')
  const [status, ledgers, actualSpeech] = await Promise.all([
    roundsStatus(s),
    Promise.all(([4, 5, 3] as const).map((role) => ledger(s, role, version))),
    speech(s).catch(() => null),
  ])
  if (!Array.isArray(status) || !u32(status[0])) throw Error('WORLD_RULES')
  const gear = status[0]
  const target = consensus(ledgers, 'target')
  const previous = consensus(ledgers, 'previous')
  return {
    at: s.at,
    gear,
    version,
    state: phase(ledgers, target, gear),
    ledgers,
    target,
    previous,
    changes: previous && target ? differences(previous, target) : null,
    actualSpeech,
  }
}
