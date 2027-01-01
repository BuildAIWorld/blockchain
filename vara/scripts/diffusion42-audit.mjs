// Read-only verification of finalized observations, no wallet, RPC or HTTP.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { bls12_381 } from '@noble/curves/bls12-381'
import { replayTerrain7 } from '@myaiworld/game-core'
import { worldPoint, worldId } from '@myaiworld/protocol'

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
const abi = journal.pin.abi
assert.equal(abi, 42)
const lock = JSON.parse(
  readFileSync(new URL('./foundation-contracts-v' + abi + '-positions.json', import.meta.url)),
)
assert.deepEqual(
  journal.pin.codes,
  lock.map((p) => p.codeId),
)
assert.equal(journal.pin.root.origin, world)
assert(log.every((e) => e.world === world))
for (const c of rows('config')) {
  assert.deepEqual(c.lock, lock)
  assert.equal(c.journal.pin.abi, abi)
  assert.deepEqual(c.journal.peers, journal.peers)
}
const txs = rows('final')
const blocks = new Map(rows('block').map((b) => [b.hash, b]))
const proofs = []
for (const r of log.filter((e) => e.kind === 'round' || e.kind === 'recovered')) {
  if (proofs[r.t - 1]) {
    const old = proofs[r.t - 1]
    for (const key of [
      'head',
      'raw',
      'orders',
      'closed',
      'inputs',
      'summary',
      'witness',
      'moves',
      'extra',
    ])
      assert.deepEqual(r[key], old[key])
  } else {
    assert.equal(r.t, proofs.length + 1)
    proofs.push(r)
  }
}
const snapshots = rows('snapshot')
const zero = Buffer.alloc(32)
const pk = Buffer.from(
  '83cf0f2896adee7eb8b5f01fcad3912212c437e0073e911fb90022d3e760183c8c4b450b6a0a6c3ac6a5776a2d1064510d1fec758c921cc22b0e17e63aaf4bcb5ed66304de9cf809bd274ca73bab4af5a6e9c76a4bc09e76eae8991ef5ece45a',
  'hex',
)
const { territory, origin } = snapshots[0]
assert.deepEqual(origin, [7, 5])
assert.equal(territory.active, 400000000)
assert.deepEqual(
  territory.centers,
  [-85, 0, 85].flatMap((z) => [-85, 0, 85].map((x) => worldId(x, z))),
)
const state = replayTerrain7(territory.centers, [16 * territory.active, 8 * territory.active])
const firstTarget = rows('plans')[0]?.orders[0][2][0]
const { x: cx, z: cz } = worldPoint(
  firstTarget === undefined ? territory.centers[0] : firstTarget - 1048578,
)
const rounds = [],
  cells = [],
  issued = new Map()
let comparisons = 0
function verify(r) {
  const { t, closed, witness, inputs, summary, moves, extra } = r
  const [H, h, version, orders, draw] = closed
  const expired = t === 9
  const [S, source] = draw ?? [null, inputs[3][1]]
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
  assert(
    release - ms >= 6000 && release - ms < 9000 && h >= H + 2 && (expired ? h >= H + 8 : h < H + 8),
  )
  if (expired) {
    assert.deepEqual([draw, sig, L], [null, null, null])
    assert(
      txs.some((x) => x.t === t && x.name === 'Rounds.Expire') &&
        !txs.some((x) => x.t === t && x.name === 'proof'),
    )
  } else
    assert(
      bls12_381.verifyShortSignature(
        from(sig),
        createHash('sha256').update(le(q, 8).reverse()).digest(),
        pk,
        { DST: 'BLS_SIG_BLS12381G1_XMD:SHA-256_SSWU_RO_NUL_' },
      ),
    )
  const proof = txs.find((x) => x.t === t && x.name === 'proof')
  if (!expired) assert.deepEqual([proof.sig, proof.pulse, proof.end], [sig, q, H])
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
  if (!expired) {
    const s = B('MAW/map/37', from(world), le(t), a, from(g0[2]), from(g2[2]), from(sig))
    assert.equal(hex(s), S)
    assert.equal(hex(B('MAW/terrain/37', s, x)), L)
  }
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
    expired,
    signatureObservedMs: proof?.observedMs ?? null,
    g0,
    g2,
    A,
    X,
    S,
    L,
    sig,
    proofGasEstimate: proof?.sim.min_limit ?? null,
  }
}

const genesisView = (name) =>
  rows('view').find((v) => v.name === name && v.args === '00000000').value
const [ms, pulse, signature] = genesisView('Rounds.Witness')
const [count, digest, first, last] = genesisView('Rounds.Inputs')
const summary = genesisView('WorldActivity.Summary')
assert.deepEqual(
  [count, digest, first[0], last[0], pulse],
  [0, hex(zero), summary[2], summary[2] + 2, Math.ceil((ms - 1692803367000) / 3000) + 3],
)
assert(
  bls12_381.verifyShortSignature(
    from(signature),
    createHash('sha256').update(le(pulse, 8).reverse()).digest(),
    pk,
    { DST: 'BLS_SIG_BLS12381G1_XMD:SHA-256_SSWU_RO_NUL_' },
  ),
)
const draw = B('MAW/map/37', zero, le(0), zero, from(first[2]), from(last[2]), from(signature))
const genesis = hex(B('MAW/terrain/37', draw, zero))
assert.equal(summary[8], genesis)
let head = hex(zero)
function check(snapshot, t, L) {
  const { plots, pool, manifest } = snapshot
  assert.deepEqual(manifest.slice(2), [[], 0, 0, t, head])
  const batch = new Map()
  for (const row of plots) {
    const [key, raw, stock] = row
    const b = from(raw)
    assert.equal(b.length, 46)
    assert.deepEqual(stock.slice(2, 4), [b[16], b[17]])
    if (b.readUInt32LE(12) < t) {
      assert.deepEqual(row, issued.get(key))
      comparisons++
      continue
    }
    assert.equal(b.readUInt32LE(12), t)
    assert(!issued.has(key))
    const slot = territory.centers.indexOf(key)
    batch.set(key, B(Buffer.of(slot < 0 ? 1 : 3), from(L), le(slot < 0 ? key : slot, 8)))
  }
  assert.equal(batch.size, [81, 1, 39, 32, 40, 48, 56, 64, 1, 0, 1][t])
  assert.equal(issued.size + batch.size, plots.length)
  assert.equal(snapshot.territory.count, plots.length)
  const terrain = batch.size ? state.batch(batch, !t) : new Map()
  for (const row of plots) {
    const [k, raw] = row
    if (!batch.has(k)) continue
    const b = from(raw)
    const p = terrain.get(k)
    const { kind, levelDm, outlet } = p.flow
    const corners = [19, 21, 23, 25].map((i) => b.readInt16LE(i))
    const drift = [27, 28, 29, 30].map((i) => b.readInt8(i))
    assert.deepEqual(
      [
        [b[16], b[17]],
        b.readInt8(18),
        corners,
        drift,
        b[31],
        b.readInt16LE(32),
        b.readInt16LE(34),
        b[36],
        b[37],
        b.readInt16LE(38),
        b[40],
        b.readInt16LE(41),
        b[43],
        b.readInt16LE(44),
      ],
      [
        p.initial,
        p.terrain,
        p.cornersDm,
        p.drift,
        p.water,
        p.forest,
        p.vein,
        p.ports,
        p.family,
        p.moisture,
        kind,
        levelDm ?? -32768,
        outlet?.side ?? 255,
        outlet?.levelDm ?? 0,
      ],
      'Cell ' + k,
    )

    issued.set(k, row)
    cells.push({ key: k, ...worldPoint(k), round: t, winner: Number(b.readBigUInt64LE()), ...p })
  }
  assert.deepEqual(state.remaining(), pool)
}
check(snapshots[0], 0, genesis)
for (const r of proofs) {
  const raw = from(r.raw)
  const size = Buffer.alloc(2)
  assert(raw.length >= 64 && raw.length < 16384)
  size.writeUInt16LE(4 * raw.length + 1)
  assert.deepEqual(raw.subarray(0, 36), Buffer.concat([from(world), le(r.t)]))
  head = hex(B(from(head), le(r.t), size, raw))
  assert.equal(r.head, head)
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
      const layer = (p) =>
        p.round
          ? 3
          : Math.min(
              ...territory.centers.map(
                (k) => Math.abs(worldPoint(k).x - p.x) + Math.abs(worldPoint(k).z - p.z),
              ),
            )
      assert(
        c.round < b.round ||
          (c.round === b.round &&
            (layer(c) < layer(b) || (layer(c) === layer(b) && c.key < b.key))),
      )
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
    assert.deepEqual(new Set(won), new Set(r.expired ? [] : ids))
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
{
  for (const config of rows('config')) {
    const trace = rows('block').filter((b) => b.run === config.run)
    for (const [i, b] of trace.entries())
      if (i) {
        assert.equal(b.n, trace[i - 1].n + 1)
        assert.equal(b.header.parentHash, trace[i - 1].hash)
      }
  }
  if (out !== '--partial') {
    assert.equal(new Set(txs.map((x) => x.tx)).size, txs.length)
    assert.equal(new Set(txs.filter((x) => x.name === 'Birth.Apply').map((x) => x.owner)).size, 9)
    assert.equal(txs.filter((x) => x.name === 'proof').length, 9)
    assert.equal(txs.filter((x) => x.name === 'Rounds.Expire').length, 1)
    const last = snapshots.find((x) => x.label === 'round10')
    const follow = snapshots.filter((x) => x.label === 'round10' && x.run !== last.run)
    assert.equal(follow.length, 1)
    for (const snap of follow) {
      assert(snap.h > last.h)
      for (const key of ['plots', 'pool', 'manifest', 'territory', 'origin'])
        assert.deepEqual(snap[key], last[key])
    }
  }
  const payees = new Set([...blocks.values()].map((b) => b.payee).filter(Boolean))
  assert.equal(payees.size, 1)
  const beneficiary = [...payees][0]
  for (const r of rounds) {
    const sent = txs.filter((x) => x.t === r.t)
    const history = [...blocks.values()].filter((b) => b.gear >= r.open && b.gear <= r.h)
    assert.equal(history.length, r.h - r.open + 1)
    assert(sent.every((y) => history.some((b) => b.hash === y.hash)))
    let gas = 0n
    for (const b of history) {
      assert.equal(b.txs.length, sent.filter((y) => y.hash === b.hash).length)
      const paid = b.eventData
        .filter(
          ([, m, k, a]) =>
            m === 'balances' && k === 'Transfer' && a[0] === b.bank && a[1] === beneficiary,
        )
        .reduce((s, e) => s + BigInt(e[3][2]), 0n)
      assert.equal(paid % BigInt(log[0].price), 0n)
      gas += paid / BigInt(log[0].price)
    }
    const receipts = rows('view').filter(
      (v) => v.hash === r.hash && v.name === 'Settlement.Receipt' && v.value[2] === r.t,
    )
    assert.equal(receipts.length, r.orders)
    for (const [, address, nonce] of proofs[r.t - 1].closed[3]) {
      const request = sent.find(
        (x) => x.owner === address && x.name.endsWith('Register') && x.values[0] === nonce,
      )
      const rec = receipts.find(
        (v) => v.args === address.slice(2) + le(nonce, 8).toString('hex') + '0'.repeat(16),
      ).value
      assert.deepEqual(rec[3][1], [])
      rec[3] = rec[3][0].map((p) => worldId(...p))
      const archived = proofs[r.t - 1]
      const ix = archived.closed[3].findIndex(([, a, n]) => address === a && nonce === n)
      assert.deepEqual(rec, archived.orders[ix][1])
      assert.deepEqual(
        archived.orders[ix][0][4],
        request.values.at(-3)[1].map((p) => worldId(...p)),
      )
      assert.equal(rec[1], r.expired ? 3 : 2)
      assert.equal(rec[2], r.t)
      assert.deepEqual(
        new Set(rec[3]),
        new Set(r.expired ? [] : request.values.at(-3)[1].map((p) => worldId(...p))),
      )
      assert.equal(rec[4] + rec[5], request.value)
      assert.equal(rec[5], r.expired ? 10000000000 : 0)
      const order = rows('view').find(
        (v) =>
          v.hash === r.hash &&
          v.name === 'Settlement.Order' &&
          v.args === address.slice(2) + le(nonce, 8).toString('hex') + '0'.repeat(16),
      ).value
      assert.equal(order[2], request.value)
      assert.equal(order[3][1], r.h)
      if (r.expired) {
        const refunds = order[5].filter(([purpose]) => purpose === 2)
        assert.equal(refunds.length, 1)
        assert.deepEqual(refunds[0].slice(1, 4), [address, rec[5], 1])
        assert(refunds[0][4])
      }
    }
    const extra = proofs[r.t - 1].extra
    assert.equal(extra.length, [2, 4, 6, 8].includes(r.t) ? 1 : 0)
    for (const event of extra)
      assert(
        event[2] === 1 && sent.some((x) => x.name === 'Birth.Apply' && x.ids.includes(event[3])),
      )
    r.receipts = receipts.map((v) => v.value)
    r.finalizedAt = blocks.get(r.hash).n
    r.gas = Number(gas)
    r.fee = sent.reduce((s, x) => s + Number(x.paid), 0)
    r.added = cells.filter((c) => c.round === r.t).length
    r.transactions = sent.map((x) => x.tx)
    r.extraHeights = extra.map((x) => [x[6], x[7]])
    r.intentHeads = rows('intent')
      .filter((x) => x.t === r.t && x.name.endsWith('Register'))
      .map((x) => x.before)
    assert.equal(r.intentHeads.length, r.orders)
    assert(r.intentHeads.every((hash) => blocks.get(hash).gear < r.H))
  }
}
const result = {
  world,
  genesis,
  followHeight: snapshots.at(-1).h,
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
      receivedLagMs: signatureObservedMs === null ? null : signatureObservedMs - release,
      total,
    }),
  ),
)
if (out !== '--partial') {
  assert(rows('complete').length === 1 && rounds.length === 10 && N === 289 && cells.length === 363)
  assert.equal(stats.patchEdges, 544)
  assert.equal(result.players.length, 5)
  assert.equal(
    rounds.reduce((s, r) => s + r.orders, 0),
    28,
  )
  for (const f of rows('failed')) {
    assert.equal(f.t, 1)
    assert.equal(f.error, "TypeError: Cannot read properties of null (reading '4')")
    assert(proofs[0].kind === 'recovered')
  }
  writeFileSync(out, JSON.stringify(result, null, 2) + '\n', { flag: 'wx' })
}
