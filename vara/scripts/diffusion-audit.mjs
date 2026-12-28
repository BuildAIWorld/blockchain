// Read-only verification of finalized observations, no wallet, RPC or HTTP.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { bls12_381 } from '@noble/curves/bls12-381'
import { replayTerrain6 } from '@myaiworld/game-core'
import { worldPoint, worldId } from '@myaiworld/protocol'
import lock from './foundation-contracts-v37.json' with { type: 'json' }

const B = (...a) => a.reduce((h, x) => h.update(x), createHash('blake2s256')).digest()
const from = (x) => Buffer.from(x.slice(2), 'hex')
const hex = (b) => '0x' + b.toString('hex')
const le = (n, size = 4) => {
  const b = Buffer.alloc(size)
  if (size === 8) b.writeBigUInt64LE(BigInt(n))
  else b.writeUIntLE(n, 0, size)
  return b
}
const [out, ...files] = process.argv.slice(2)
assert(files.length)
const log = files.flatMap((f) =>
  readFileSync(f, 'utf8')
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line)),
)
const rows = (k) => log.filter((x) => x.kind === k)
const { world, journal } = log[0]
assert(log.every((e) => e.world === world))
for (const c of rows('config')) {
  assert.deepEqual(c.lock, lock)
  assert.equal(c.journal.pin.abi, 37)
  assert.deepEqual(c.journal.peers, journal.peers)
}
const txs = rows('final')
const blocks = new Map(rows('block').map((b) => [b.hash, b]))
const proofs = rows('round')
const snapshots = rows('snapshot')
const zero = Buffer.alloc(32)
const pk = Buffer.from(
  '83cf0f2896adee7eb8b5f01fcad3912212c437e0073e911fb90022d3e760183c8c4b450b6a0a6c3ac6a5776a2d1064510d1fec758c921cc22b0e17e63aaf4bcb5ed66304de9cf809bd274ca73bab4af5a6e9c76a4bc09e76eae8991ef5ece45a',
  'hex',
)
const { territory, origin } = snapshots[0]
const state = replayTerrain6(territory.centers, [16 * territory.active, 8 * territory.active])
const { x: cx, z: cz } = worldPoint(territory.centers[0])
const rounds = [],
  cells = [],
  issued = new Map()
let comparisons = 0
function verify(r) {
  const { t, closed, witness, inputs, summary, moves, extra } = r
  const [H, h, version, orders, [S, source]] = closed
  const [ms, q, sig] = witness
  const [count, A, g0, g2] = inputs
  const [v, open, end, rule, n, X, excess, conflicts, L] = summary
  assert.deepEqual(
    [v, open, end, rule, count, n, excess, conflicts],
    [2, H - 8, H, version, moves.length, extra.length, 0, 0],
  )
  assert.deepEqual([g0[0], g2[0], source], [H, H + 2, g2[1]])
  assert(![g0[2], g2[2]].includes(hex(zero)))
  assert.equal(q, Math.ceil((ms - 1692803367000) / 3000) + 3)
  const release = 1692803367000 + 3000 * (q - 1)
  assert(release - ms >= 6000 && release - ms < 9000 && h >= H + 2 && h < H + 8)
  assert(
    bls12_381.verifyShortSignature(
      from(sig),
      createHash('sha256').update(le(q, 8).reverse()).digest(),
      pk,
      { DST: 'BLS_SIG_BLS12381G1_XMD:SHA-256_SSWU_RO_NUL_' },
    ),
  )
  const proof = txs.find((x) => x.t === t && x.name === 'proof')
  assert.deepEqual([proof.sig, proof.pulse, proof.end], [sig, q, H])
  const reg = txs.filter((x) => x.t === t && x.name.endsWith('Register'))
  assert.equal(reg.length, orders.length)
  for (const [who, address, nonce] of orders)
    assert(
      reg.some(
        (x) =>
          x.owner === address &&
          x.values[0] === nonce &&
          x.values[1] === who &&
          x.h >= open &&
          x.h < H,
      ),
    )
  let a = zero,
    x = zero
  assert.equal(new Set(moves.map((row) => row[0])).size, count)
  for (const [id, b] of moves) {
    assert(
      b >= open && b < H && txs.some((y) => y.ids.includes(id) && y.name === 'WorldMobility.Move'),
    )
    a = B(a, from(id))
  }
  const seen = new Set()
  for (const [index, src, k, id, , , b, c, result] of extra) {
    assert(
      index === seen.size && src === journal.peers[k === 1 ? 3 : 5] && b >= open && b <= c && c < H,
    )
    seen.add(src + k + id)
    x = B('MAW/activity/2', x, from(src), Buffer.of(k), from(id), from(result))
  }
  assert.equal(seen.size, n)
  assert.deepEqual([hex(a), hex(x)], [A, X])
  const s = B('MAW/map/37', from(world), le(t), a, from(g0[2]), from(g2[2]), from(sig))
  assert.equal(hex(s), S)
  assert.equal(hex(B('MAW/terrain/37', s, x)), L)
  const seal = [...blocks.values()].find((z) => z.gear === H)
  const last = [...blocks.values()].find((z) => z.gear === H - 1)
  const observed = rows('finality').find((z) => z.n >= seal.n)
  const frozen = rows('finality').find((z) => z.n >= last.n)
  assert(observed && frozen)
  for (const event of [observed, frozen]) assert.equal(blocks.get(event.hash).n, event.n)
  return {
    t,
    open,
    H,
    h,
    orders: orders.length,
    count,
    n,
    ms,
    q,
    release,
    observedBlock: observed.n,
    orderFinalBlock: frozen.n,
    orderLagMs: frozen.observedMs - release,
    observedMs: observed.observedMs,
    observedLagMs: observed.observedMs - release,
    signatureObservedMs: proof.observedMs,
    g0,
    g2,
    A,
    X,
    S,
    L,
    sig,
    proofGasEstimate: proof.sim.min_limit,
  }
}
function check(snapshot, t, L) {
  const { tiles, pool, stock } = snapshot
  const batch = new Map()
  for (const [i, row] of tiles.entries()) {
    const [key, , , , , round, amount] = row[0]
    assert.deepEqual(stock[i]?.slice(2, 4), amount)
    if (round < t) {
      assert.deepEqual(row, issued.get(key))
      comparisons++
      continue
    }
    assert.equal(t, round)
    batch.set(key, t ? B(Buffer.of(1), from(L), le(key, 8)) : B(from(origin[3]), le(key, 8)))
  }
  assert.equal(batch.size, [108, 1, 39, 32, 40, 48, 56, 64][t])
  assert.equal(issued.size + batch.size, tiles.length)
  const replay = state.batch(batch, t === 0)
  for (const row of tiles) {
    const [[key, winner, sale, cls, , , initial], surface, habitat, flow] = row
    if (issued.has(key)) continue
    const p = replay.get(key)
    const { kind, levelDm, outlet } = p.flow
    assert.deepEqual(
      [cls, sale, initial, surface, habitat, flow],
      [
        p.terrain,
        p.sale,
        p.initial,
        [p.cornersDm, p.heightDm, p.reliefDm, p.water, p.mixed, p.terrain, p.forest, p.vein],
        [p.ports, p.family, p.moisture],
        [p.drift, kind, levelDm, outlet ? [outlet.side, outlet.levelDm] : null],
      ],
    )
    issued.set(key, row)
    cells.push({ key, ...worldPoint(key), round: t, winner, sample: hex(batch.get(key)), ...p })
  }
  assert.deepEqual(state.remaining(), pool)
}
check(snapshots[0], 0)
for (const r of proofs) {
  assert.equal(r.t, rounds.length + 1)
  const decoded = verify(r)
  const snap = snapshots.find((s) => s.hash === r.hash && s.label === 'round' + r.t)
  check(snap, r.t, decoded.L)
  rounds.push({ ...decoded, hash: r.hash, total: issued.size })
}
const index = new Map(cells.map((c) => [c.x + ',' + c.z, c]))
assert.equal(index.size, cells.length)
const patch = cells.filter((c) => Math.max(Math.abs(c.x - cx), Math.abs(c.z - cz)) <= 8)
const counts = Array(7).fill(0)
const stats = {
  allEdges: 0,
  crossRound: 0,
  ports: 0,
  open: 0,
  merges: 0,
  distinctLevels: 0,
  patchEdges: 0,
  unlike: 0,
  isolated: 0,
}
const inlets = new Map()
const classes = [0, 0, 0, 0]
const shape = (c) => (c.water ? 0 : c.terrain <= 2 ? 1 : c.terrain - 1)
const directions = [
  [-1, 0],
  [1, 0],
  [0, -1],
  [0, 1],
]
for (const c of cells) {
  assert.equal(worldId(c.x, c.z), c.key)
  if (c.round) counts[c.terrain + 2]++
  const local = patch.includes(c)
  if (local) classes[shape(c)]++
  let matching = false
  for (const [d, [dx, dz]] of directions.entries()) {
    const b = index.get([c.x + dx, c.z + dz].join(','))
    const outlet = c.flow.outlet?.side === d
    const ownBit = (c.ports >> d) & 1
    if (!b) {
      assert.equal(ownBit, Number(outlet))
      if (outlet) stats.open++
      continue
    }
    if (d % 2) {
      stats.allEdges++
      if (c.round !== b.round) stats.crossRound++
      if (local && patch.includes(b)) {
        stats.patchEdges++
        if (shape(c) !== shape(b)) stats.unlike++
      }
    }
    if (local && patch.includes(b) && shape(c) === shape(b)) matching = true
    const mask = 1 << (d >> 1)
    for (let i = 0; i < 4; i++)
      if ((i & mask) === (d % 2) * mask) {
        assert.equal(c.cornersDm[i], b.cornersDm[i ^ mask])
        assert.equal(c.drift[i], b.drift[i ^ mask])
      }
    assert.equal(ownBit, (b.ports >> (d ^ 1)) & 1)
    assert.equal(ownBit, Number(outlet || b.flow.outlet?.side === (d ^ 1)))
    if (outlet) {
      const level = c.flow.outlet.levelDm
      assert(c.flow.levelDm > level && level >= 0)
      assert(b.flow.levelDm === null || b.flow.levelDm <= level)
      assert(c.round < b.round || (c.round === b.round && c.key < b.key))
      stats.ports++
      if (!inlets.has(b.key)) inlets.set(b.key, [])
      inlets.get(b.key).push([c.key, level])
    }
  }
  if (local && !matching) stats.isolated++
}
for (const v of inlets.values()) {
  if (v.length > 1) stats.merges++
  if (new Set(v.map((pair) => pair[1])).size > 1) stats.distinctLevels++
}
const N = patch.length
const expected = 1 - classes.reduce((a, x) => a + x * (x - 1), 0) / (N * (N - 1))
stats.Q = expected > 0 ? stats.unlike / stats.patchEdges / expected : null
for (const r of rounds) {
  const planned = rows('plans').find((a) => a.t === r.t)
  for (const [winner, , ids] of planned.orders) {
    const won = cells.filter((c) => c.round === r.t && c.winner === winner).map((c) => c.key)
    assert.deepEqual(new Set(won), new Set(ids))
  }
}
const fees = txs.reduce((s, r) => s + BigInt(r.paid), 0n)
for (const f of txs) {
  const block = blocks.get(f.hash)
  assert(block && block.txs.some((x) => x[1] === f.tx))
}
const costs = [...blocks.values()]
  .filter((b) => b.txs.length)
  .map((b) => ({
    height: b.gear,
    txs: b.txs.length,
    ours: b.txs.filter((tx) => txs.some((r) => r.tx === tx[1])).length,
    bankTransfer: b.charge,
    feeRecipient: b.payee,
  }))
const result = {
  world,
  origin,
  territory,
  cx,
  cz,
  comparisons,
  stats,
  classes,
  counts,
  players: rows('players')[0]?.members,
  rounds,
  cells,
  inlets: [...inlets],
  fees: String(fees),
  costs,
  price: log[0].price,
  txCount: txs.length,
}
console.log({ N, classes, counts, stats, comparisons, fees: String(fees) })
console.table(
  rounds.map(
    ({ t, H, h, orders, count, n, observedLagMs, release, signatureObservedMs, total }) => ({
      t,
      H,
      h,
      orders,
      count,
      n,
      observedLagMs,
      receivedLagMs: signatureObservedMs - release,
      total,
    }),
  ),
)
if (out !== '--partial') {
  assert(rows('complete').length === 1 && rounds.length === 7 && N === 289 && cells.length === 388)
  assert.equal(stats.patchEdges, 544)
  assert.equal(result.players.length, 5)
  assert.equal(
    rounds.reduce((s, r) => s + r.orders, 0),
    25,
  )
  assert.equal(rows('failed').length, 0)
  writeFileSync(out, JSON.stringify(result, null, 2) + '\n', { flag: 'wx' })
}
