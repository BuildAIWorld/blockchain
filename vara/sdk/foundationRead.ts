import { point } from './foundationWire.js'
// A Snapshot never fetches a second head. Unknown delivery and absent data are
// distinct from zero balances, empty seats and a completed decision.
import { blake2AsHex } from '@polkadot/util-crypto'
import { tileAt } from './foundationTiles.js'
import type { Snapshot } from './foundation.js'
import { VARA_LOCAL } from './config.js'

const zero = '0x' + '00'.repeat(32)
type Id = number | string
type Weather = [number, number, number, number, number, number, number]
type Plot = [Id, Id, number, number, boolean]
type Sky = [number, number, [number, number, number], number, number, number, number, boolean]
type Local = [number, number, number, number, Weather, [number, number, number, number, number]]
type Birth = [
  string,
  string,
  string,
  [Id, Id, number, Id, string, string, number, number],
  number,
  string,
]
type Control = [string, Id, Id, number]
type Position = [Id, Id, number, [string, Id] | null]
type Money = [Id, Id, Id, Id, Id, Id, Id]
const air = '(i16,u8,u16,u16,u16,i16,u8)'
// Each frame owns its own Land page index. Never reuse the map reader's
// cross-block display cache for local weather, ownership or transaction checks.
type Holding = [number, number, number, number, boolean]
const landPages = new WeakMap<Snapshot, Map<number, Holding>>()
export function indexHoldings(s: Snapshot, rows: [number, Holding][]) {
  const index = landPages.get(s) ?? new Map()
  for (const [id, row] of rows) index.set(id, row)
  landPages.set(s, index)
}
function localHolding(s: Snapshot, id: Id): Promise<(Plot | null)[]> {
  const row = typeof id === 'number' && landPages.get(s)?.get(id)
  if (row) return Promise.resolve([[...row]])
  return s.read(
    5,
    'Estate.Page',
    'Vec<Option<(u64,u64,u32,u32,bool)>>',
    s.encode('Vec<(i32,i32)>', [point(id)]),
  ) as Promise<(Plot | null)[]>
}
export async function conditionsAt(s: Snapshot, plot: Id) {
  const args = s.encode('((i32,i32),Option<u32>)', [point(plot), null])
  const [sky, regional, surface, page] = await Promise.all([
    s.read(
      1,
      'WorldSky.SkyAt',
      'Option<(u32,u64,(i32,i32,u8),u64,u8,u32,u32,bool)>',
      args,
    ) as Promise<Sky | null>,
    s.read(1, 'WorldClimate.RegionalWeather', 'Option<(u32,u32,' + air + ')>', args) as Promise<
      [number, number, Weather] | null
    >,
    tileAt(s, Number(plot)).then((tile) => tile?.[1] ?? null),
    localHolding(s, plot),
  ])
  if (!sky || !regional || sky[0] !== regional[0] || page.length !== 1) throw Error('WORLD_WEATHER')
  const stock = page[0]!
  if (!surface && stock) throw Error('WORLD_UNREVEALED_STOCK')
  let local: Local | null = null
  if (surface && stock) {
    local = (await s.read(
      1,
      'WorldClimate.ProjectCover',
      'Option<(u32,u32,u8,i16,' + air + ',[u16;5])>',
      s.encode('((i32,i32),([i32;4],i32,i32,u8,bool),u32)', [point(plot), surface.slice(0, 5), stock[2]]),
    )) as Local | null
    if (!local || local[0] !== sky[0] || local[1] !== regional[1]) throw Error('WORLD_COVER')
  }
  return {
    at: s.at,
    plot,
    sky,
    regional,
    surface,
    stock,
    local,
    deliveryPending: !!surface && !stock,
  }
}
export async function residentAt(s: Snapshot, id: Id) {
  const subject = s.encode('((H256,H256),u32,u64,u64)', [[VARA_LOCAL, s.peers[0]], 1, 0, id])
  const token = s.encode('u64', id)
  const [birth, controller, position, inventory] = await Promise.all([
    s.read(
      3,
      'ResidentIdentity.BirthOf',
      'Option<(H256,H256,H256,(u64,u64,u32,u64,H256,Text,u32,u8),u32,H256)>',
      subject,
    ) as Promise<Birth | null>,
    s.read(
      3,
      'ResidentIdentity.ControlOf',
      'Option<(H256,u64,u64,u8)>',
      subject,
    ) as Promise<Control | null>,
    s.read(
      4,
      'WorldMobility.Position',
      'Option<(u64,u64,u32,Option<(H256,u128)>)>',
      token,
    ) as Promise<Position | null>,
    s.read(5, 'Estate.Inventory', '(u64,u64,u64)', token) as Promise<[Id, Id, Id]>,
  ])
  if (!birth && !controller) return null
  if (!controller || !birth || birth[1] !== s.peers[0] || birth[2] !== s.peers[3] || !position)
    throw Error('WORLD_RESIDENT')
  return { at: s.at, id, birth, controller, position, inventory }
}
export async function accountsAt(s: Snapshot) {
  const ledgers = await Promise.all(
    ([3, 4, 5] as const).map(async (role) => {
      const amounts = (await s.read(
        role,
        'Settlement.Money',
        '(u128,u128,u128,u128,u128,u128,u128)',
      )) as Money
      const [received, pending, due, sent, refunded, locked, burned] = amounts.map(BigInt) as [
        bigint,
        bigint,
        bigint,
        bigint,
        bigint,
        bigint,
        bigint,
      ]
      if (received !== pending + due + sent + refunded + locked + burned) throw Error('WORLD_MONEY')
      return { role, received, pending, due, sent, refunded, locked, burned }
    }),
  )
  return { at: s.at, ledgers }
}
type Mandate = [string, [string, string], string, string, number, number, number, string, number]
type Office = [string, number, Id | null, Id]
type Decision = [string, string, number, number]
type Registration = [
  Decision | null,
  number,
  [string, string, number, number] | null,
  [string, string, string, number] | null,
]
type Issuer = [[string, [number, number, number], [Id, Id], Id], Id, Id, number, number]
export async function councilAt(s: Snapshot) {
  if (s.peers[7] === zero) return null
  const [mandate, technical, leader, latest, registration, issuer] = await Promise.all([
    s.read(
      7,
      'Governance.Mandate',
      'Option<(H256,[H256;2],H256,H256,u32,u8,u32,H256,u32)>',
    ) as Promise<Mandate | null>,
    s.read(
      7,
      'Offices.Current',
      'Option<(H256,u32,Option<u64>,u64)>',
      '01',
    ) as Promise<Office | null>,
    s.read(
      7,
      'Offices.Current',
      'Option<(H256,u32,Option<u64>,u64)>',
      '02',
    ) as Promise<Office | null>,
    s.read(7, 'Governance.Latest', 'Option<(u64,H256)>') as Promise<[Id, string] | null>,
    s.read(
      0,
      'Admission.Status',
      '(Option<(H256,H256,u8,u32)>,u32,Option<(H256,H256,u32,u32)>,Option<(H256,H256,H256,u32)>)',
    ) as Promise<Registration>,
    s.read(
      5,
      'Trade.Issuer',
      'Option<((H256,(u32,u32,u32),[u64;2],u64),u64,u64,u32,u32)>',
      s.encode('u64', 1),
    ) as Promise<Issuer | null>,
  ])
  if (
    !mandate ||
    !latest ||
    !technical ||
    Boolean(leader) !== (mandate[5] === 1) ||
    technical[0] !== mandate[3] ||
    technical[1] !== mandate[4] ||
    mandate[2] !== s.peers[8]
  )
    throw Error('WORLD_CHARTER')
  if (issuer && issuer[0][0] !== s.peers[9]) throw Error('WORLD_ISSUER')
  return { at: s.at, mandate, technical, leader, latest, registration, issuer }
}
export async function motionAt(s: Snapshot, sequence: Id) {
  if (s.peers[7] === zero) return null
  const record = (await s.read(
    7,
    'Review.Preimage',
    'Option<(H256,Bytes)>',
    s.encode('u64', sequence),
  )) as [string, string] | null
  if (!record) return null
  const [digest, bytes] = record
  if (blake2AsHex(bytes) !== digest) throw Error('WORLD_PREIMAGE')
  const motion = await s.read(
    7,
    'Governance.Motion',
    'Option<(u8,H256,u32,u8,u32,u32,Option<H256>,Vec<H256>,Vec<(u64,H256,u64,u32)>,u32)>',
    digest.slice(2),
  )
  if (!motion) throw Error('WORLD_MOTION')
  return { at: s.at, digest, bytes, motion }
}

// Return the signed registration references and ordered non-registration events
// from one finalized frame. A pending or expired round has no replacement draw.
export async function surveyEvidence(s: Snapshot, round: number) {
  if (!Number.isInteger(round) || round < 1 || round > 0xffffffff) throw Error('WORLD_ROUND')
  const args = s.encode('u32', round)
  type Sample = [number, number, string]
  type Event = [string, number, number, number, number, Id]
  type Closed = [number, number, number, [number, string, Id][], [string, number] | null]
  const [[count, digest, first, last], closed, witness] = await Promise.all([
    s.read(
      4,
      'Rounds.Inputs',
      '(u32,H256,Option<(u32,u32,H256)>,Option<(u32,u32,H256)>)',
      args,
    ) as Promise<[number, string, Sample | null, Sample | null]>,
    s.read(
      4,
      'WorldAtlas.ClosedRound',
      'Option<(u32,u32,u32,Vec<(u64,H256,u128)>,Option<(H256,u32)>)>',
      args,
    ) as Promise<Closed | null>,
    s.read(4, 'Rounds.Witness', 'Option<(u64,u32,Option<[u8;48]>)>', args) as Promise<
      [number, number, string | null] | null
    >,
  ])
  const activity: Event[] = []
  const journeys = new Set<string>()
  while (activity.length < count) {
    const page = (await s.read(
      4,
      'Rounds.Activity',
      'Vec<(H256,u32,u64,u64,u64,u128)>',
      s.encode('(u32,u32)', [round, activity.length]),
    )) as Event[]
    if (!page.length || page.length > 32 || activity.length + page.length > count)
      throw Error('WORLD_ACTIVITY')
    for (const [message, height] of page) {
      if (journeys.has(message) || (closed && height >= closed[0])) throw Error('WORLD_ACTIVITY')
      journeys.add(message)
    }
    activity.push(...page)
  }
  if (witness) {
    const [sealed, pulse, signature] = witness
    if (
      !first ||
      !Number.isSafeInteger(sealed) ||
      sealed < 1692803367000 ||
      pulse !== Math.ceil((sealed - 1692803367000) / 3000) + 3 ||
      (signature !== null && (!/^0x[0-9a-f]{96}$/.test(signature) || !closed?.[4]))
    )
      throw Error('WORLD_WITNESS')
  }
  if (
    closed?.[4] &&
    (!first ||
      !last ||
      first[0] !== closed[0] ||
      last[0] !== closed[0] + 2 ||
      last[0] > closed[1] ||
      !witness?.[2] ||
      closed[4][1] !== last[1])
  )
    throw Error('WORLD_SAMPLE')
  type Entry = [number, string, number, string, [string, Id], Id, number, number, string]
  const summary = (await s.read(
    4,
    'WorldActivity.Summary',
    'Option<(u8,u32,u32,u32,u32,H256,u32,u32,Option<H256>)>',
    args,
  )) as [number, number, number, number, number, string, number, number, string | null] | null
  const entries: Entry[] = []
  if (summary) {
    const [version, open, end, rule, size, , , , terrain] = summary
    if (
      version !== 2 ||
      open >= end ||
      size > 64 ||
      activity.some((row) => row[1] < open || row[1] >= end) ||
      (closed && (closed[0] !== end || closed[2] !== rule)) ||
      !!terrain !== !!closed?.[4]
    )
      throw Error('WORLD_ACTIVITY')
    const seen = new Set<string>()
    while (entries.length < size) {
      const page = (await s.read(
        4,
        'WorldActivity.Entries',
        'Vec<(u32,H256,u8,H256,(H256,u128),u64,u32,u32,H256)>',
        s.encode('(u32,u32)', [round, entries.length]),
      )) as Entry[]
      if (!page.length || page.length > 32 || entries.length + page.length > size)
        throw Error('WORLD_ACTIVITY')
      for (const row of page) {
        const [seq, source, kind, message, order, who, at, accepted, result] = row
        const key = [source, kind, message].join('/')
        if (
          seq !== entries.length ||
          kind < 1 ||
          kind > 4 ||
          source !== s.peers[kind === 1 ? 3 : 5] ||
          source === zero ||
          order[0] === zero ||
          BigInt(order[1]) === 0n ||
          BigInt(who) === 0n ||
          message === zero ||
          result === zero ||
          at < open ||
          at > accepted ||
          accepted >= end ||
          seen.has(key)
        )
          throw Error('WORLD_ACTIVITY')
        entries.push(row)
        seen.add(key)
      }
    }
  } else if (closed || first || last || count) throw Error('WORLD_ACTIVITY')
  return { at: s.at, round, first, last, activity, digest, closed, witness, summary, entries }
}
