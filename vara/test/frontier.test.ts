import { test } from 'node:test'
import assert from 'node:assert/strict'
import { entryFee, planRoute, quoteRoute, replayRoute, travelBreakdown } from '../sdk/frontier.js'
import { worldId as id, openFrontier } from '../sdk/worldGrid.js'
const a = id(0, 0),
  b = id(1, 0),
  c = id(2, 0)
const via = [id(0, 1), id(1, 1), id(2, 1)]
const map = new Map([a, b, c, ...via].map((i) => [i, entryFee(i === b ? -3 : 1)]))
const empty = new Set<number>()
test('cheapest route avoids costly crossing, manual route pays each entry', () => {
  const r = planRoute(map, a, { to: c }, empty)
  assert.deepEqual(r.path, [a, ...via, c])
  assert.equal(r.fare, 400000000n)
  const manual = quoteRoute(map, a, [a, b, a, b, c, b])
  assert.equal(manual.fare, 2600000000n)
  assert.deepEqual(replayRoute(a, manual.steps, manual.packed), manual.path)
  assert.throws(() => replayRoute(a, 1, Uint8Array.of(4)), /ENCODING/)
  assert.throws(() => quoteRoute(map, a, [b, c]), /STALE/)
  assert.throws(() => quoteRoute(map, a, [a, c]), /ADJACENT/)
  assert.throws(() => quoteRoute(map, a, [a, id(-1, 0)]), /UNKNOWN/)
})
test('one common known origin for a batch, no travel if already there', () => {
  const t = id(1, -1),
    u = id(0, -1),
    v = id(-1, 0)
  const open = new Set([t, u, v])
  assert.equal(planRoute(map, a, { targets: [u, v] }, open).steps, 0)
  assert.throws(() => planRoute(map, a, { targets: [t, v] }, open), /SPLIT_BATCH/)
  assert.throws(() => planRoute(map, a, { targets: [t, t] }, open), /INVALID_TARGETS/)
  assert.throws(() => planRoute(map, a, { targets: [t] }, empty), /INVALID_TARGETS/)
  const m = new Map(map).set(id(0, -1), 1n)
  assert.deepEqual(planRoute(m, a, { targets: [t] }, open).path, [a, u])
  assert.throws(
    () =>
      planRoute(
        new Map([
          [a, 1n],
          [c, 1n],
        ]),
        a,
        { to: c },
        empty,
      ),
    /UNREACHABLE/,
  )
})
test('outer edge follows masks, no rectangular auto-fill or row wrap', () => {
  const start = id(127, 0),
    edge = id(128, 0),
    next = id(129, 0)
  const plot = { id: start, x: 127, z: 0, mask: 0 }
  assert.deepEqual(openFrontier([plot]), [])
  const open = new Set(openFrontier([{ ...plot, mask: 2 }]).map((p) => id(p.x, p.z)))
  assert.deepEqual([...open], [edge])
  const m = new Map([
    [start, 1n],
    [edge, 1n],
  ])
  assert.throws(() => planRoute(m, start, { targets: [next] }, open), /INVALID_TARGETS/)
  assert.deepEqual(replayRoute(start, 1, quoteRoute(m, start, [start, edge]).packed), [start, edge])
  assert.throws(() => quoteRoute(m, start, [start, start + 1]), /ADJACENT/)
})
test('successful travel remains payable after registration rejection, loss or timeout', () => {
  for (const state of ['rejected', 'expired', { won: 0 }] as const)
    assert.deepEqual(travelBreakdown(3n, 100n, 2, state), {
      attached: 203n,
      travelDue: 3n,
      exploreDue: 0n,
      pending: 0n,
      refund: 200n,
    })
  assert.equal(travelBreakdown(3n, 100n, 2, 'invalidMove').refund, 203n)
  assert.equal(travelBreakdown(3n, 100n, 2, 'registered').pending, 200n)
  assert.equal(travelBreakdown(3n, 100n, 2, { won: 1 }).refund, 100n)
  assert.equal(travelBreakdown(3n, 100n, 0, { won: 0 }).travelDue, 3n)
  assert.equal(travelBreakdown(0n, 100n, 1, { won: 1 }).travelDue, 0n)
  assert.throws(() => travelBreakdown(0n, 100n, 1, { won: 2 }))
})

test('all 512 binary terrain layouts on a 3x3 grid match exhaustive simple paths', () => {
  const cells = Array.from({ length: 9 }, (_, i) => id(i % 3, Math.floor(i / 3)))
  for (let mask = 0; mask < 512; mask++) {
    const weights = cells.map((_, i) => (mask & (1 << i) ? 8n : 1n))
    const m = new Map(cells.map((cell, i) => [cell, weights[i]!]))
    let cheapest = 100n
    function visit(i: number, seen: number, total: bigint) {
      if (total >= cheapest) return
      if (i === 8) {
        cheapest = total
        return
      }
      for (const j of [i - 1, i + 1, i - 3, i + 3]) {
        if (j < 0 || j > 8 || Math.abs((i % 3) - (j % 3)) > 1 || seen & (1 << j)) continue
        visit(j, seen | (1 << j), total + weights[j]!)
      }
    }
    visit(0, 1, 0n)
    assert.equal(planRoute(m, cells[0]!, { to: cells[8]! }, empty).fare, cheapest)
  }
})
