// Offline verification of the ABI 42 DEV exercise. The input is the read-only
// driver's finalized snapshot. No secret keys, RPC or SDK resolution.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { bls12_381 } from '@noble/curves/bls12-381'
import { replayTerrain7 } from '@myaiworld/game-core'

const from = (hex) => Buffer.from(hex.slice(2), 'hex')
const uint64 = (value) => {
  const bytes = Buffer.alloc(8)
  bytes.writeBigUInt64LE(BigInt(value))
  return bytes
}
const pk = Buffer.from(
  '83cf0f2896adee7eb8b5f01fcad3912212c437e0073e911fb90022d3e760183c8c4b450b6a0a6c3ac6a5776a2d1064510d1fec758c921cc22b0e17e63aaf4bcb5ed66304de9cf809bd274ca73bab4af5a6e9c76a4bc09e76eae8991ef5ece45a',
  'hex',
)
const lines = readFileSync(process.argv[2], 'utf8')
  .split('\n')
  .filter((row) => /^Replay42 /.test(row))
assert.equal(lines.length, 1)
const { h, centers, total, cap, origin, rows, rounds, pool } = JSON.parse(lines[0].slice(9))
assert.deepEqual(origin.slice(0, 2), [7, 5])
assert.equal(cap, 400000000)
const replay = replayTerrain7(centers, [cap * 16, cap * 8])
const byRound = Map.groupBy(rows, ([, hex]) => from(hex).readUInt32LE(12))
assert.equal(byRound.get(0).length, 9 * centers.length)
let cells = 0,
  signatures = 0
const visited = new Set()
for (const [index, { r, ms, sig, terrain }] of rounds.entries()) {
  assert.equal(index, r)
  const issued = byRound.get(r) ?? []
  if (!terrain) {
    assert(!sig && !issued.length)
    continue
  }
  {
    const pulse = Math.ceil((ms - 1692803367000) / 3000) + 3
    assert(
      bls12_381.verifyShortSignature(
        from(sig),
        createHash('sha256').update(uint64(pulse).reverse()).digest(),
        pk,
        { DST: 'BLS_SIG_BLS12381G1_XMD:SHA-256_SSWU_RO_NUL_' },
      ),
    )
    signatures++
  }
  const batch = new Map()
  for (const [k] of issued.sort(([a], [b]) => a - b)) {
    assert(!visited.has(k))
    visited.add(k)
    const hash = createHash('blake2s256')
    const slot = centers.indexOf(k)
    hash.update(Buffer.of(slot < 0 ? 1 : 3))
    batch.set(
      k,
      hash
        .update(from(terrain))
        .update(uint64(slot < 0 ? k : slot))
        .digest(),
    )
  }
  const plots = replay.batch(batch, r === 0)
  for (const [k, hex] of issued) {
    const b = from(hex)
    const p = plots.get(k)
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
    cells++
  }
}
assert.equal(cells, total)
assert.deepEqual(replay.remaining(), pool)
console.log({ h, cells, signatures, pool })
