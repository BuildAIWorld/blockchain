import { encodeRoute, replayRoute } from '@myaiworld/protocol'
import { hexToU8a, u8aToHex } from '@polkadot/util'
import { explorationHeaders as survey, mobilityHeaders as travel } from './genesisHeaders.js'
import { amount, query, type Registry } from './registry.js'
import { genesisScope } from './worldRegistry.js'
import { worldPoint } from './worldGrid.js'

type Encode = (type: string, value: unknown) => string
export type Location = { id: number; revision: number; updated: number }

export function travelCalls(reg: Registry) {
  const encode: Encode = (type, value) => u8aToHex(reg.api.createType(type, value).toU8a()).slice(2)
  const view = (at: string, payload: string, type: string, route: 7 | 8 = 7) => {
    if (reg.deployment !== 23 || !reg.root) throw Error('UNSUPPORTED_DEPLOYMENT')
    return query(reg, payload, at, type, 0, route)
  }
  async function limits(at: string) {
    const row = await view(at, survey.SurveyLimits, '(u16,u8,u8,u8)', 8)
    if (!Array.isArray(row) || row.join('/') !== '2/10/32/8') throw Error('SURVEY_LIMITS')
    return 10
  }
  async function position(at: string, serial: number): Promise<Location> {
    const row = (await view(
      at,
      travel.Position + encode('u64', serial),
      'Option<(u64,u64,u32,Option<(H256,u128)>)>',
    )) as [number, number, number, unknown] | null
    if (!row || !Number.isSafeInteger(row[1]) || (row[1] === 0) !== (row[3] === null))
      throw Error('POSITION_REQUIRED')
    worldPoint(row[0])
    return { id: row[0], revision: row[1], updated: row[2] }
  }
  const { journey, exploration } = travelHistory(encode, reg.owner, (at, surveying, args, type) =>
    view(at, (surveying ? survey.Exploration : travel.Journey) + args, type, surveying ? 8 : 7),
  )
  async function payload(
    at: string,
    nonce: string,
    token: number,
    origin: Location,
    path: readonly number[],
    fare: bigint,
    targets: readonly number[],
    round: number,
    epoch: bigint,
    version: number,
    expiry: number,
  ) {
    const { start, steps, packed } = encodeRoute(path)
    if (
      start !== origin.id ||
      steps > 256 ||
      (!steps && !targets.length) ||
      targets.length > 10 ||
      new Set(targets).size !== targets.length
    )
      throw Error('SELECTION')
    const route = [steps, Array.from(packed)]
    const price = steps
      ? ((await view(
          at,
          travel.QuoteRoute + encode('(u64,(u16,Vec<u8>))', [start, route]),
          'Option<(u64,u128)>',
        )) as [number, string] | null)
      : [start, 0]
    if (!price || price[0] !== path.at(-1) || BigInt(price[1]!) !== fare)
      throw Error('QUOTE_CHANGED')
    return (
      (steps ? (targets.length ? survey.MoveAndRegister : travel.Move) : survey.Register) +
      encode('(u128,u64,(u64,u64))', [nonce, token, [start, origin.revision]]) +
      (steps ? encode('(u16,Vec<u8>)', route) : '') +
      (targets.length ? encode('(u32,Vec<u64>)', [round, targets]) : '') +
      encode('(u64,u32,u16,u8,u32)', [epoch, version, 1, 1, expiry]) +
      encode('(u32,u32)', genesisScope)
    )
  }
  return { limits, position, payload, journey, exploration }
}

export function travelHistory(
  encode: Encode,
  owner: string,
  read: (at: string, survey: boolean, args: string, type: string) => Promise<unknown>,
) {
  async function journey(at: string, serial: number, revision: number) {
    const row = (await read(
      at,
      false,
      encode('(u64,u64)', [serial, revision]),
      'Option<((H256,u128),H256,u32,(u64,u64),u64,(u16,Vec<u8>),(u64,u32,u16,u8,u32),u128,u32)>',
    )) as
      | [
          [string, string],
          string,
          number,
          [number, number],
          number,
          [number, string],
          [number, number, number, number, number],
          string,
          number,
        ]
      | null
    if (!row) return
    const [
      [wallet, nonce],
      message,
      height,
      [start, previous],
      end,
      [steps, bytes],
      quote,
      fare,
      round,
    ] = row
    const path = replayRoute(start, steps, hexToU8a(bytes))
    if (path.at(-1) !== end || previous + 1 !== revision || steps > 256) throw Error('JOURNEY')
    return {
      wallet,
      nonce: BigInt(nonce).toString(),
      message,
      height,
      path,
      quote,
      fare: amount(BigInt(fare)),
      round,
    }
  }
  async function exploration(at: string, nonce: string) {
    const row = (await read(
      at,
      true,
      encode('(H256,u128)', [owner, nonce]),
      'Option<(u64,u64,u64,u64,Option<u64>,u32,u8,u128,u128,Vec<(u64,u8,u128)>)>',
    )) as
      | [
          number,
          string,
          number,
          number,
          number | null,
          number,
          number,
          string,
          string,
          [number, number, string][],
        ]
      | null
    if (!row) return
    const [serial, epoch, end, revision, trip, round, state, fare, refund, results] = row
    return {
      serial,
      epoch: BigInt(epoch),
      end,
      revision,
      trip,
      round,
      state,
      fare: amount(BigInt(fare)),
      refund: amount(BigInt(refund)),
      results: results.map(([id, status, paid]) => ({ id, status, paid: amount(BigInt(paid)) })),
    }
  }
  return { journey, exploration }
}
