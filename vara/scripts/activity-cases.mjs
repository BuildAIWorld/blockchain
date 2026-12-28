// Acceptance for the complete EXP-0006 schedule. Never send or replay a transaction.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { auditRecords } from './activity-audit.mjs'

const data = process.argv
  .slice(2)
  .flatMap((file) => readFileSync(file, 'utf8').trim().split('\n').map(JSON.parse))
const by = (kind) => data.filter((r) => r.kind === kind)
const result = auditRecords(data)
const rounds = by('round'),
  txs = by('final')
const one = (t) => rounds[t - 1]
const calls = (t, name) => txs.filter((z) => z.t === t && z.name === name)
assert.equal(by('failed').length, 0)
assert.deepEqual(
  rounds.map((r) => r.t),
  Array.from({ length: 13 }, (_, i) => i + 1),
)
assert.deepEqual(
  rounds.map((r) => r.entries.map((e) => e[2])),
  [[], [1], [2], [3, 4], [2], [], [], [], [], [], [], [], Array(64).fill(3)],
)
assert.deepEqual(
  rounds.map((r) => r.moves.length),
  rounds.map((r) => +(r.t === 5)),
)
assert.deepEqual(
  result.rounds.map((r) => r.awards.length),
  [8, 8, 8, 8, 8, 8, 64, 0, 64, 64, 64, 64, 55],
)
const proof = calls(1, 'proof')[0],
  repeat = calls(1, 'repeat')[0]
assert.equal(proof.body, repeat.body)
assert(proof.h < repeat.h)
assert(
  by('view').some(
    (v) =>
      v.name === 'WorldAtlas.ClosedRound' &&
      v.hash === repeat.hash &&
      JSON.stringify(v.value) === JSON.stringify(one(1).closed),
  ),
)
assert.equal(one(2).orders.length, 1)
assert.notEqual(one(2).orders[0].payer, one(2).entries[0][4][0])
assert.equal(calls(3, 'Operations.Buy')[0].values.at(-1)[1][0], 0)
assert(one(4).entries[0][7] < one(4).entries[1][7])
assert.equal(one(5).moves[0][0], one(5).entries[0][3])
assert.equal(calls(5, 'Operations.Buy')[0].values[2].length, 2)
const receipt = (name) => by('receipt').find((r) => r.t === 5 && r.name === name).receipt
assert.equal(receipt('Operations.Buy')[3].length, 1)
assert.equal(receipt('Operations.Harvest')[1], 0)
assert.equal(result.rounds[5].awards.filter((a) => a.players.length === 2).length, 5)
const late = calls(6, 'Operations.Buy')[0]
assert(one(6).logs.some((l) => l[2] === late.ids[0] && l[5] >= one(6).closed[0]))
assert(result.rounds[7].expired)
const expired = one(8).orders[0]
assert.deepEqual(expired.receipt.slice(4, 6), [expired.order[4], expired.terms[3]])
const closed = (t) => by('snapshot').find((s) => s.label === 'close-' + t)
for (const key of ['pool', 'plots', 'stock']) assert.deepEqual(closed(7)[key], closed(8)[key])
const burst = calls(13, 'harvestBatch').sort((a, b) => a.h - b.h)
assert.equal(new Set(burst.map((z) => z.owner)).size, 5)
assert.equal(new Set(burst.map((z) => z.h)).size, 5)
const ids = burst.flatMap((z) => z.ids)
assert.equal(ids.length, 65)
assert.deepEqual(
  one(13).entries.map((e) => e[3]),
  ids.slice(0, 64),
)
assert.deepEqual(
  result.rounds[12].omitted.map((l) => l[2]),
  ids.slice(64),
)
const before = closed(12),
  after = closed(13)
for (const {
  values: [, , id, k, n, amount],
} of burst.flatMap((z) => z.items)) {
  const balance = (s) => s.stock[s.plots.findIndex((p) => p[0] === id)][k + 2]
  assert.deepEqual([balance(before), amount, balance(after)], [n, 1, n - 1])
}
assert(
  by('snapshot').some(
    (s) => s.label === 'followup' && s.h > after.h && s.rows.length === after.plots.length,
  ),
)
// A changed decoded summary or a different set of receipt pages must be rejected.
one(13).summary[6] = 0
assert.throws(() => auditRecords(data), assert.AssertionError)
one(13).summary[6] = 1
one(2).entries[0][7]++
assert.throws(() => auditRecords(data), assert.AssertionError)
console.log('13 scenarios, 65 inventory debits, receipt/summary negative controls passed')
