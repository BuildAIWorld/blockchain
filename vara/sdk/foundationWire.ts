// Only the SDK uses a numeric plot code. The live ABI carries signed pairs.
// Encoded history retains the original canonical grid keys.
import { worldId, worldPoint } from '@myaiworld/protocol'
import type { ApiPromise } from '@polkadot/api'
import { hexToU8a } from '@polkadot/util'

export const partitionCode = '0xdf21d2fb34410678d8e2faed348302bd779127f73e40367efd758ee6c68c308e'
export type XY = [number, number]
export function point(id: number | string): XY {
  const { x, z } = worldPoint(Number(id))
  return [x, z]
}
export function plot(p: XY) {
  return worldId(p[0], p[1])
}
export type Survey = [number, number, number]
export function validSurvey(values: unknown): values is Survey {
  if (!Array.isArray(values) || values.length !== 3) return false
  const [window, observation, grace] = values
  return [window, observation, grace].every((n) => Number.isInteger(n) && n > 0) &&
    observation >= 2 && window + observation + 1 + grace <= 0xffffffff
}

export function validSites(sites: XY[]) {
  return (
    Array.isArray(sites) &&
    sites.length >= 1 &&
    sites.length <= 9 &&
    sites.every(
      (p, i) =>
        Array.isArray(p) &&
        p.length === 2 &&
        p.every((n) => Number.isInteger(n) && n >= -524287 && n <= 524286) &&
        (sites.length > 1 || (p[0] === 0 && p[1] === 0)) &&
        sites.slice(0, i).every(([x, y]) => Math.max(Math.abs(x - p[0]), Math.abs(y - p[1])) >= 4),
    )
  )
}

const terms = '(u32,u32,u64,u128,Vec<u64>,u32,u32,H256,Bytes)'
const receipt = '(u8,u8,u32,Vec<u64>,u128,u128,u32)'
const payment = '(u8,H256,u128,u32,Option<(H256,u32)>)'
const order = 'H256,u32,u128,Option<(H256,u32)>,u128,Vec<' + payment + '>'
const trip = '((u64,u64),u64,(u16,Bytes),u64,u128,u32,u64,u16,u8)'
const purchase = '(u64,((u64,u64),(u16,Bytes),u128),Option<((bool,u64,u64,u32),Bytes)>)'
const journal = '(u32,u32,u32,Vec<(u64,H256,u128)>,Option<(H256,u32)>)'
const extra =
  '((u32,u32,u32),Vec<(u32,H256,u8,H256,(H256,u128),u64,u32,u32,H256)>,H256,u32,u32,Option<H256>)'
const sample =
  '(' +
  extra +
  ',Vec<(H256,u32,u64,u64,u64,u128)>,H256,Option<(u32,u32,H256)>,Option<(u32,u32,H256)>)'
export const roundType =
  '(H256,u32,' + journal + ',' + sample + ',Vec<(' + terms + ',' + receipt + ')>)'
export function unpack(api: ApiPromise, type: string, bytes: string) {
  const record = api.createType(type, hexToU8a(bytes))
  if (record.toHex() !== bytes) throw Error('WORLD_ARCHIVE')
  return record.toJSON()
}
type Terms = [number, number, number, string, number[], number, number, string, string]
type Receipt = [number, number, number, number[], string, string, number]
type Trip = [[number, number], number, unknown, number, string, number, number, number, number]
type Details = [Terms, string, number, string, unknown, string, unknown[], Trip | null]
export function archivedOrder(api: ApiPromise, role: number, bytes: string, method: string) {
  const details = '(' + terms + ',' + order + ',Option<' + (role === 4 ? trip : 'Null') + '>)'
  const saleFields = role === 5 ? ',Option<' + purchase + '>,Option<(H256,u64,u32)>' : ''
  const type = '(' + receipt + ',Option<' + details + '>' + saleFields + ')'
  const [r, o, sale] = unpack(api, type, bytes) as unknown as [
    Receipt,
    Details | null,
    [number, unknown, unknown] | null,
  ]
  if (method === 'Settlement.Receipt') return r
  if (method === 'Operations.PurchaseResult') return sale?.[2] ?? null
  if (!o) return null
  if (method === 'Settlement.Order') return o.slice(1, -1)
  const t = o[0]
  if (method === 'Settlement.OrderTerms') return t
  const j = o[7]
  if (!j || r[0] === 23) return null
  return [
    t[2],
    j[3],
    j[1],
    j[6],
    r[0] === 24 ? j[6] : null,
    j[5],
    r[1],
    j[4],
    r[5],
    t[4].map((id) => {
      const state = r[1] === 2 && !r[3].includes(id) ? 4 : r[1]
      return [id, state, state === 2 ? t[3] : 0]
    }),
  ]
}

export type ArchivedRound = [
  string,
  number,
  unknown,
  [
    [[number, number, number], unknown[], string, number, number, string | null],
    unknown[],
    string,
    unknown,
    unknown,
  ],
  unknown[],
]
export function roundReply(
  [, , closed, [extra, moves, digest, first, last]]: ArchivedRound,
  method: string,
  start: number,
) {
  switch (method) {
    case 'WorldAtlas.ClosedRound':
      return closed
    case 'Rounds.Inputs':
      return [moves.length, digest, first, last]
    case 'Rounds.Activity':
      return moves.slice(start, start + 32)
    case 'WorldActivity.Summary':
      return [3, ...extra[0], extra[1].length, ...extra.slice(2)]
    case 'WorldActivity.Entries':
      return extra[1].slice(start, start + 32)
    default:
      throw Error('WORLD_ARCHIVE')
  }
}

// The generic council inspector uses native signatures. Game and council business
// views project only the plot fields back to the public numeric IDs.
// Keep the inspector out of the player bundle. Tests compare these result types to Rust.
export const coordinateReplies: ReadonlyMap<string, string> = new Map([
  [
    'ResidentIdentity.BirthOf',
    'Option<(H256,H256,H256,(u64,(i32,i32),u32,u64,H256,Text,u32,u8),u32,H256)>',
  ],
  ['Settlement.Receipt', 'Option<(u8,u8,u32,(Vec<(i32,i32)>,Vec<u64>),u128,u128,u32)>'],
  ['Settlement.OrderTerms', 'Option<(u32,u32,u64,u128,Vec<(i32,i32)>,u32,u32,H256,Vec<u8>)>'],
  ['GeographyView.Territory', '(u32,u64,u64,Vec<(i32,i32)>)'],
  ['Rounds.Status', '(u32,u32,u32,u64,u128,Vec<(i32,i32)>,Option<(u32,Vec<(i32,i32)>,u128)>)'],
  ['Operations.PurchaseResult', 'Option<((bool,Option<(i32,i32)>,u64,u32),Vec<u8>)>'],
  ['Neighborhood.District', '(u64,u64,Vec<(u64,(i32,i32),u64,u32,Text,u32,u8)>)'],
  ['Conversation.Messages', 'Vec<(u64,(i32,i32),u64,u64,u64,u32,u64,Text)>'],
  ['WorldMobility.Position', 'Option<((i32,i32),u64,u32,Option<(H256,u128)>)>'],
  ['WorldMobility.QuoteRoute', 'Option<((i32,i32),u128)>'],
  [
    'WorldMobility.Journey',
    'Option<((H256,u128),H256,u32,((i32,i32),u64),(i32,i32),(u16,Vec<u8>),(u64,u32,u16,u8,u32),u128,u32)>',
  ],
  [
    'WorldExploration.Exploration',
    'Option<(u64,u64,(i32,i32),u64,Option<u64>,u32,u8,u128,u128,Vec<((i32,i32),u8,u128)>)>',
  ],
  ['Rounds.Activity', 'Vec<(H256,u32,u64,u64,(i32,i32),u128)>'],
])
export function responseType(method: string, type: string) {
  return coordinateReplies.get(method) ?? type
}
export function project(method: string, row: unknown) {
  if (!Array.isArray(row)) return row
  switch (method) {
    case 'ResidentIdentity.BirthOf':
      row[3][1] = plot(row[3][1])
      break
    case 'Settlement.Receipt': {
      const [plots, ids] = row[3]
      const spatial = [1, 2, 3, 4, 6, 24].includes(row[0])
      if ((spatial ? ids : plots).length) throw Error('WORLD_RECEIPT')
      row[3] = spatial ? plots.map(plot) : ids
      break
    }
    case 'GeographyView.Territory':
      row[3] = row[3].map(plot)
      break
    case 'Settlement.OrderTerms':
      row[4] = row[4].map(plot)
      break
    case 'Rounds.Status':
      row[5] = row[5].map(plot)
      if (row[6]) row[6][1] = row[6][1].map(plot)
      break
    case 'Operations.PurchaseResult':
      if (row[0][0] !== (row[0][1] !== null)) throw Error('WORLD_PURCHASE')
      row[0][1] = row[0][1] ? plot(row[0][1]) : 0
      break
    case 'WorldMobility.Position':
    case 'WorldMobility.QuoteRoute':
      row[0] = plot(row[0])
      break
    case 'WorldMobility.Journey':
      row[3][0] = plot(row[3][0])
      row[4] = plot(row[4])
      break
    case 'WorldExploration.Exploration':
      row[2] = plot(row[2])
      for (const item of row[9]) item[0] = plot(item[0])
      break
    case 'Neighborhood.District':
    case 'Conversation.Messages':
      for (const item of method === 'Neighborhood.District' ? row[2] : row) item[1] = plot(item[1])
      break
    case 'Rounds.Activity':
      for (const item of row) item[4] = plot(item[4])
      break
  }
  return row
}
