import { point } from './foundationWire.js'
import { tileAt } from './foundationTiles.js'
import { validPriority } from './foundationLimits.js'
// A quote is bound to one verified foundation and one finalized snapshot.
// The caller supplies a complete path. The adapter never searches for one.
import { available } from './foundationLimits.js'
import { encodeRoute } from '@myaiworld/protocol'
import { compactAddLength, stringToU8a } from '@polkadot/util'
import type { Foundation, Snapshot } from './foundation.js'
import { offerAt, rulesAt, type GameRules } from './foundationRules.js'

import type { GameAction } from './foundationActionTypes.js'
export type { GameAction } from './foundationActionTypes.js'
const literal = (s: string) => compactAddLength(stringToU8a(s))
const scope = [0, 1]
const u64 = 2n ** 64n
const valid = (n: number) => Number.isSafeInteger(n) && n >= 0
const key = /^0x[0-9a-f]{64}$/
function check(ok: unknown): asserts ok {
  if (!ok) throw Error('WORLD_QUOTE_CHANGED')
}
function number64(n: bigint) {
  check(typeof n === 'bigint' && n >= 0n && n < u64)
}
type Status = [number, number, number, number, string, number[], unknown]
export async function gameQuote(client: Foundation, s: Snapshot, a: GameAction, shown?: GameRules) {
  check(client.world === s.world && client.owner === s.owner && s.owner !== '0x' + '00'.repeat(32))
  const { encode } = s
  const token = 'token' in a ? a.token : 0
  check(valid(token) && (!('token' in a) || token > 0))
  if ('nonce' in a) check(typeof a.nonce === 'bigint' && a.nonce > 0n && a.nonce < 2n ** 128n)
  if ('epoch' in a) number64(a.epoch)
  if ('revision' in a) number64(a.revision)
  if ('ticket' in a) number64(a.ticket)
  const encodedToken = encode('u64', token)
  const [status, { rules, nextRuleBlock, surveyLimit }] = await Promise.all([
    s.read(
      4,
      'Rounds.Status',
      '(u32,u32,u32,u64,u128,Vec<(i32,i32)>,Option<(u32,Vec<(i32,i32)>,u128)>)',
      encodedToken,
    ) as Promise<Status>,
    rulesAt(s),
  ])
  const { version } = rules
  const [now, round, deadline, , , pending] = status
  if (shown) check(shown.version === version && shown.digest === rules.digest)
  if (a.kind === 'buy' || (a.kind === 'travel' && a.targets.length)) {
    const current = rules.limits
    if (shown) {
      const expected = shown.limits
      check(
        a.kind === 'buy'
          ? expected.current.version === current.current.version
          : expected.round.version === current.round.version &&
              expected.entriesUsed === current.entriesUsed &&
              expected.playersUsed === current.playersUsed,
      )
    }
    if (a.kind === 'travel')
      check(a.targets.length <= available(current, now, deadline, pending.length > 0))
  }
  if ('until' in a) check(valid(a.until) && a.until > now && a.until <= 0xffffffff)
  if ('epoch' in a) {
    const control = (await s.read(
      3,
      'Residents.Controller',
      'Option<(H256,u64)>',
      encodedToken,
    )) as [string, string] | null
    check(control && BigInt(control[1]) === a.epoch)
    if (a.kind !== 'protect' && !(a.kind === 'handover' && [8, 10].includes(a.action)))
      check(control[0] === s.owner)
  }
  const expected = 'epoch' in a ? [a.epoch, version] : null
  function tx(role: 3 | 4 | 5 | 6, call: ReturnType<Foundation['target']>, value = 0n) {
    return {
      world: s.world,
      owner: s.owner,
      at: s.at,
      role,
      program: call.program,
      payload: call.payload,
      value,
      nonce: 'nonce' in a ? a.nonce : null,
      until: 'until' in a ? a.until : null,
    }
  }
  switch (a.kind) {
    case 'birth': {
      check(rules.capabilities.birth)
      if (shown) check(shown.birth === rules.birth && shown.birthBurnBps === rules.birthBurnBps)
      check(
        valid(a.tile) &&
          valid(a.gender) &&
          a.gender <= 2 &&
          valid(a.model) &&
          a.model > 0 &&
          a.model <= 0xffffffff,
      )
      check(
        a.name.trim() === a.name &&
          Array.from(a.name).length <= 24 &&
          /[\p{L}\p{N}]/u.test(a.name) &&
          !/[\p{Cc}\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/u.test(a.name),
      )
      const surface = (await tileAt(s, a.tile))?.[1]
      check(surface && (surface[5] === 1 || surface[5] === 2))
      const edition = (await s.read(
        2,
        'WorldCatalog.TypeAt',
        'Option<(u32,H256)>',
        encode('(u32,u32)', [1, a.model]),
      )) as [number, string] | null
      check(
        edition &&
          (a.edition
            ? edition[0] === a.edition[0] && edition[1] === a.edition[1]
            : edition[0] === 0),
      )
      return tx(
        3,
        client.target(
          3,
          'Birth.Apply',
          encode('(u128,(i32,i32),Text,u32,u8,u32,u32,(u32,u32),Option<(u32,H256)>)', [
            a.nonce,
            point(a.tile),
            literal(a.name),
            a.model,
            a.gender,
            version,
            a.until,
            scope,
            a.edition ?? null,
          ]),
        ),
        rules.birth,
      )
    }
    case 'handover': {
      check(key.test(a.target) && [7, 8, 9, 10].includes(a.action))
      if (a.action === 8 || a.action === 10) check(a.target === s.owner)
      if (a.action === 7) {
        check(rules.capabilities.handover)
        if (shown) check(shown.transfer === rules.transfer && shown.ttl === rules.ttl)
      } else {
        const offer = await offerAt(s, token, a.ticket)
        if (a.escrow !== undefined)
          check(offer.escrow === a.escrow && offer.version === a.offerVersion)
      }
      return tx(
        3,
        client.target(
          3,
          'Residents.Handover',
          encode('(u128,u8,u64,H256,u64,(u64,u32),u32,(u32,u32))', [
            a.nonce,
            a.action,
            token,
            a.target,
            a.ticket,
            expected,
            a.until,
            scope,
          ]),
        ),
        a.action === 7 ? rules.transfer : 0n,
      )
    }
    case 'protect':
      check(
        key.test(a.target) &&
          valid(a.delay) &&
          a.delay <= 0xffffffff &&
          [11, 12, 13, 14, 15].includes(a.action),
      )
      return tx(
        3,
        client.target(
          3,
          'Residents.Protect',
          encode('(u128,u8,u64,(u64,u64),H256,u32,u64,(u32,u32))', [
            a.nonce,
            a.action,
            token,
            [a.epoch, a.revision],
            a.target,
            a.delay,
            a.ticket,
            scope,
          ]),
        ),
      )
    case 'expire':
      check(a.round === round && deadline > 0 && now >= deadline + rules.observation + 1 + rules.grace)
      return tx(4, client.target(4, 'Rounds.Expire', encode('(u128,u32)', [a.nonce, round])))
    case 'buy':
    case 'travel':
    case 'say': {
      const pos = (await s.read(
        4,
        'WorldMobility.Position',
        'Option<(u64,u64,u32,Option<(H256,u128)>)>',
        encodedToken,
      )) as [number, string, number, unknown] | null
      check(pos && BigInt(pos[1]) === a.revision)
      if (a.kind === 'say') {
        const [last, at] = (await s.read(6, 'Conversation.Rate', '(u64,u32)', encodedToken)) as [
          string,
          number,
        ]
        const { speechCooldown, speechProofTtl } = rules
        check(speechCooldown && speechProofTtl)
        if (a.previous && now - at < speechCooldown) throw Error('SPEECH_COOLDOWN')
        check(a.id === pos[0] && BigInt(last) === a.previous && a.until - now <= speechProofTtl)
        check(
          a.text.trim() &&
            stringToU8a(a.text).length <= 180 &&
            !/[\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(a.text),
        )
        return tx(
          6,
          client.target(
            6,
            'Conversation.Say',
            encode('(u64,u64,(i32,i32),u64,u64,u32,Text)', [
              token,
              a.epoch,
              point(a.id),
              a.revision,
              a.previous,
              a.until,
              literal(a.text),
            ]),
          ),
        )
      }
      check(rules.capabilities.travel)
      if (shown) check(shown.stepLimit === rules.stepLimit && shown.travel === rules.travel && shown.travelBurnBps === rules.travelBurnBps)
      const { start, steps, packed } = encodeRoute(a.path)
      const n = a.kind === 'buy' ? a.ids.length : a.targets.length
      check(
        pos[0] === start &&
          steps <= rules.stepLimit &&
          (steps || n) &&
          (a.kind === 'buy' ||
            (n <= surveyLimit &&
              a.targets.every(valid) &&
              new Set(a.targets).size === n &&
              (!n || round === a.round))),
      )
      const route = [steps, Array.from(packed)]
      const price = steps
        ? ((await s.read(
            4,
            'WorldMobility.QuoteRoute',
            'Option<(u64,u128)>',
            encode('((i32,i32),(u16,Vec<u8>))', [point(start), route]),
          )) as [number, string] | null)
        : [start, 0]
      check(price && price[0] === a.path.at(-1) && BigInt(price[1]!) === a.fare)
      if (a.kind === 'buy') {
        check(
          rules.buy !== undefined &&
            BigInt(a.ids.length) * rules.buy + a.fare > 0n &&
            a.ids.length > 0 &&
            a.ids.length <= rules.batch &&
            a.ids.every((id) => valid(id) && a.path.includes(id)) &&
            a.ids.includes(a.path.at(-1)!) &&
            new Set(a.ids).size === a.ids.length &&
            validPriority(a.priority, n),
        )
        for (const [i, id] of a.ids.entries()) {
          const encoded = encode('(i32,i32)', point(id))
          const [title, rows] = await Promise.all([
            s.read(
              5,
              'Estate.Title',
              'Option<(i8,u8,u64,u64,u64,u8,u64,u64,u64)>',
              encoded,
            ) as Promise<number[] | null>,
            tileAt(s,id),
          ])
          const cell = rows?.[0]
          check(
            title?.[1] === 1 &&
              cell?.[0] === id &&
              (now >= cell[3] || cell[1] === token) &&
              Number(now < cell[3]) === ((a.priority[i >> 3]! >> (i % 8)) & 1),
          )
        }
        return tx(
          5,
          client.target(
            5,
            'Operations.Buy',
            encode(
              '(u128,u64,Vec<(i32,i32)>,(u64,u32),u32,Vec<u8>,(u32,u32),(((i32,i32),u64),(u16,Vec<u8>),u128))',
              [
                a.nonce,
                token,
                a.ids.map(point),
                expected,
                a.until,
                a.priority,
                scope,
                [[point(start), a.revision], route, a.fare],
              ],
            ),
          ),
          BigInt(a.ids.length) * rules.buy + a.fare,
        )
      }
      const deposit = n ? rules.explore : 0n
      check(deposit !== undefined && a.fare + BigInt(n) * deposit > 0n)
      if (n)
        check(
          !pending.length &&
            (deadline
              ? now < deadline
              : nextRuleBlock === null || now + rules.window <= nextRuleBlock),
        )
      const params =
        encode('(u128,u64,((i32,i32),u64))', [a.nonce, token, [point(start), a.revision]]) +
        (steps ? encode('(u16,Vec<u8>)', route) : '') +
        (n ? encode('(u32,Vec<(i32,i32)>)', [round, a.targets.map(point)]) : '') +
        encode('((u64,u32,u16,u8,u32),(u32,u32))', [[a.epoch, version, 1, 1, a.until], scope])
      return tx(
        4,
        client.target(
          4,
          steps
            ? n
              ? 'WorldExploration.MoveAndRegister'
              : 'WorldMobility.Move'
            : 'WorldExploration.Register',
          params,
        ),
        a.fare + BigInt(n) * deposit,
      )
    }
    case 'harvest': {
      check(
        valid(a.id) &&
          [0, 1].includes(a.resource) &&
          valid(a.count) &&
          a.count > 0 &&
          a.count <= 10 &&
          valid(a.remaining) &&
          a.count <= a.remaining &&
          a.remaining <= 0xffffffff,
      )
      const title = (await s.read(
        5, 'Estate.Title', 'Option<(i8,u8,u64,u64,u64,u8,u64,u64,u64)>', encode('(i32,i32)', point(a.id)),
      )) as number[] | null
      check(title && BigInt(title[6]!) === a.revision && !title[8] && !(title[5]! & 4))
      if (title[2]) check((title[4] || title[2]) === token)
      else {
        const cell = (await tileAt(s, a.id))?.[0]
        check(cell && now >= cell[3])
      }
      return tx(
        5,
        client.target(
          5,
          'Operations.Harvest',
          encode('(u128,u64,(i32,i32),u8,u32,u32,u64,(u64,u32),u32,(u32,u32))', [
            a.nonce,
            token,
            point(a.id),
            a.resource,
            a.remaining,
            a.count,
            a.revision,
            expected,
            a.until,
            scope,
          ]),
        ),
      )
    }
    case 'prepare':
      check(valid(a.id))
      return tx(
        5,
        client.target(
          5,
          'Operations.PrepareLand',
          encode('(u128,u64,(i32,i32),u64,(u64,u32),u32,(u32,u32))', [
            a.nonce,
            token,
            point(a.id),
            a.revision,
            expected,
            a.until,
            scope,
          ]),
        ),
      )
    case 'reserve':
      number64(a.last)
      check(a.until - now <= 120)
      return tx(
        5,
        client.target(
          5,
          'Trade.Reserve',
          encode('(u128,u64,u64,(u64,u32),u64,u32,(u32,u32))', [
            a.nonce,
            1,
            token,
            expected,
            a.last,
            a.until,
            scope,
          ]),
        ),
      )
    default:
      throw Error('WORLD_ACTION')
  }
}
