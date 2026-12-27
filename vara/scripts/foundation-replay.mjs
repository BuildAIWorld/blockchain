// The caller supplies a packed game-core implementation. Read only finalized
// cells and use the public journal to reconstruct the exact two-domain draws.
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { surveyEvidence, gameReceipt, accountsAt } from '../dist/index.js'
import { mapReader } from '../dist/foundationMap.js'
import { publicViews } from '../dist/foundationViews.js'
const hash = (data) =>
  '0x' + createHash('blake2s256').update(Buffer.from(data, 'hex')).digest('hex')
export async function replay(client, replayTerrain5) {
  const start = performance.now()
  const s = await client.snapshot(),
    m = await mapReader(client)(s)
  const readMs = performance.now() - start
  const { surface } = publicViews(client, () => s)
  const origin = await s.read(4, 'WorldAtlas.Origin', '(u16,u16,u32,H256,u32,u32)')
  assert.deepEqual(origin.slice(0, 2), [5, 3])
  const centers = (await s.read(4, 'GeographyView.Territory', '(u32,u64,u32,u64,u64,Vec<u64>)'))[5]
  const state = replayTerrain5(centers, [m.cap * 16, m.cap * 8])
  const counts = {},
    rounds = []
  for (let round = 0; round < m.round; round++) {
    const rows = m.plots.filter((p) => p.round === round)
    let seed = origin[3]
    if (round) {
      const { first, last, digest, closed, activity, witness } = await surveyEvidence(s, round)
      assert(closed)
      const rules = await s.read(
        4,
        'Settlement.RuleByVersion',
        'Option<(u32,u32,H256,H256,(u128,u128,u128,u128,u128),(u16,u16,u16,u16,u16),(u32,u32,u32,u32,u32))>',
        s.encode('u32', closed[2]),
      )
      const window = rules[6][1]
      let acc = '0x' + '00'.repeat(32)
      for (const e of activity) {
        assert(e[1] < closed[0] && e[1] >= closed[0] - window)
        acc = hash(s.encode('(H256,(H256,u32,u64,u64,u64,u128))', [acc, e]))
      }
      assert.equal(acc, digest)
      if (!closed[4]) {
        assert(!rows.length)
        continue
      }
      assert(witness?.[2])
      seed = hash(
        Buffer.from('MAW/map/5').toString('hex') +
          s.encode('(u32,u32,H256,(u32,u32,H256),(u32,u32,H256),u64,u32,[u8;48])', [
            round,
            closed[0],
            digest,
            first,
            last,
            ...witness,
          ]),
      )
      assert.equal(seed, closed[4][0])
      const entrants = new Map()
      for (const [token, payer, nonce] of closed[3]) {
        const { receipt, terms } = await gameReceipt(s, 4, BigInt(nonce), payer)
        assert.equal(receipt[2], round)
        const trip = await s.read(
          4,
          'WorldExploration.Exploration',
          'Option<(u64,u64,u64,u64,Option<u64>,u32,u8,u128,u128,Vec<(u64,u8,u128)>)>',
          s.encode('(H256,u128)', [payer, nonce]),
        )
        assert.equal(
          BigInt(receipt[4]),
          BigInt(trip[7]) + BigInt(terms[3]) * BigInt(receipt[3].length),
        )
        assert.equal(
          BigInt(receipt[5]),
          BigInt(terms[3]) * BigInt(terms[4].length - receipt[3].length),
        )
        for (const id of terms[4]) entrants.set(id, [...(entrants.get(id) ?? []), token])
        assert.deepEqual(
          new Set(receipt[3]),
          new Set(rows.filter((p) => p.discovererSerial === token).map((p) => p.id)),
        )
      }
      for (const p of rows) {
        const candidates = entrants.get(p.id)
        const n = candidates.length
        let h = hash(s.encode('(u8,H256,u32,u64)', [0, seed, round, p.id]))
        for (;;) {
          const v = Buffer.from(h.slice(2), 'hex').find((x) => x < Math.floor(256 / n) * n)
          if (v !== undefined) {
            assert.equal(p.discovererSerial, candidates[v % n])
            break
          }
          h = hash(h.slice(2))
        }
      }
      rounds.push([round, first[0], last[0], activity.length, closed[3].length, rows.length])
    }
    const draws = new Map(
      rows.map(({ id }) => [
        id,
        Buffer.from(
          hash(
            round
              ? s.encode('(u8,H256,u32,u64)', [1, seed, round, id])
              : s.encode('(H256,u64)', [seed, id]),
          ).slice(2),
          'hex',
        ),
      ]),
    )
    const table = state.batch(draws, !round)
    for (const row of rows) {
      const plot = table.get(row.id)
      assert.deepEqual(plot, {
        ...(await surface(s.at, row.id)),
        initial: row.initial,
        sale: row.sale,
      })
      if (round) counts[plot.terrain] = (counts[plot.terrain] ?? 0) + 1
    }
  }
  assert.deepEqual(state.remaining(), await s.read(4, 'GeographyView.Unallocated', '[u64;2]'))
  const totals = await s.read(5, 'Estate.Totals', '(u64,u64,u64,[u64;2])')
  assert.deepEqual(
    totals[3],
    state.remaining().map((n, i) => m.cap * (i ? 8 : 16) - n),
  )
  const money = await accountsAt(s)
  return {
    at: s.at,
    world: client.world,
    block: m.block,
    plots: m.plots.length,
    totals,
    counts,
    rounds,
    money,
    readMs,
    elapsed: performance.now() - start,
  }
}
