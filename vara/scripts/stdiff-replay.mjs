// Offline only. Compare actual World settlement with archived ABI 33 SCALE replies.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, realpathSync } from 'node:fs'
import { resolve } from 'node:path'
import { TypeRegistry } from '@polkadot/types'
import { auditRecords } from './activity-audit.mjs'

// Run only the preserved historical World. Current code uses a different key and seed.
const archive = process.env.STDIFF_ARCHIVE
assert(archive && realpathSync(archive) !== realpathSync('.'), 'Set STDIFF_ARCHIVE to the isolated ABI 36 source root')
const data = process.argv.slice(2).flatMap((file) =>
  readFileSync(file, 'utf8').trim().split('\n').map(JSON.parse),
)
const { rounds, replies } = auditRecords(data)
const plan = data.find((row) => row.kind === 'plan')
const snapshots = data.filter((row) => row.kind === 'snapshot')
const last = snapshots.at(-1)
assert.equal(rounds.length, 13)
assert.equal(last.plots.length, 531)
assert.equal(last.rows.length, last.plots.length)
const history = [plan.origin[3]]
const registry = new TypeRegistry()
const sample = '(u32,u32,H256)'
const movement = '(H256,u32,u64,u64,u64,u128)'
const entry = '(u32,H256,u8,H256,(H256,u128),u64,u32,u32,H256)'
const order = '(u64,(H256,u128),Vec<u64>,u128,(u8,u8,u32,Vec<u64>,u128,u128,u32))'
const capture = `(H256,u32,u32,u32,${sample},${sample},u64,u32,Option<[u8;48]>,Vec<${movement}>,Vec<${entry}>,Vec<${order}>)`
const sealed = data.filter((r) => r.kind === 'round')
assert.equal(sealed.length, rounds.length)
for (const r of sealed) {
  // Rebuild the Rust input from the original records, including losing and expired claims.
  const claims = r.orders.map(({ token, payer, nonce, terms, order, receipt }) =>
    [token, [payer, nonce], terms[4], order[2], receipt],
  )
  history.push(registry.createType(capture, [
    r.world, r.t, r.summary[1], r.closed[1], ...r.inputs.slice(2), ...r.witness,
    r.moves, r.entries, claims,
  ]).toHex().slice(2))
}
const out = execFileSync(
  '.local/cargo/bin/cargo',
  ['test', '--locked', '--manifest-path', resolve(archive, 'contracts/world/Cargo.toml'), '--lib',
    'replay_archived_draws', '--', '--ignored', '--nocapture'],
  {
    encoding: 'utf8',
    env: {
      ...process.env,
      STDIFF_HISTORY: history.join('\n'),
      CARGO_HOME: realpathSync('.local/cargo'),
      RUSTUP_HOME: resolve('.local/rustup'),
      CARGO_TARGET_DIR: resolve(archive, 'target'),
      CARGO_NET_OFFLINE: 'true',
      PATH: resolve('.local/cargo/bin') + ':' + process.env.PATH,
    },
  },
)
function rows(name) {
  const result = new Map()
  for (const line of out.split('\n')) {
    const [tag, key, ...rest] = line.split(' ')
    if (tag !== name) continue
    assert(!result.has(+key))
    result.set(+key, rest)
  }
  return result
}
const seeds = rows('seeds')
assert.equal(seeds.size, rounds.filter((r) => !r.expired).length)
const samples = rows('sample')
const pools = rows('pool')
const cells = rows('cell')
assert.equal(cells.size, last.plots.length)
assert.equal(pools.size, rounds.length)
assert.equal(samples.size, 423)
for (const { t, awards, S, L, expired } of rounds) {
  assert.deepEqual(seeds.get(t), expired ? undefined : [S.slice(2), L.slice(2)])
  const capture = snapshots.find((row) => row.label === 'close-' + t)
  assert.deepEqual(pools.get(t).map(Number), [capture.plots.length, ...capture.pool])
  for (const { id, R } of awards) assert.deepEqual(samples.get(id), [R.slice(2)])
}
const surface = '([i32;4],i32,i32,u8,bool,i32,i32)'
const flow = '(u8,Option<i16>,Option<(u8,i16)>)'
const plot = '(' + surface + ',(u8,u8,i16),' + flow + ',[u32;2],u32,u64,bool,i8,u32)'
const visible = new Map(last.rows.map((row) => [row.id, row]))
let observations = 0
const slots = new Set()
const finalPlots = new Map(last.plots.map((plot) => [plot[0], plot]))
for (const snapshot of snapshots) {
  for (const plot of snapshot.plots) assert.deepEqual(plot, finalPlots.get(plot[0]))
  for (const row of snapshot.rows) {
    const saved = visible.get(row.id)
    for (const key of ['surface', 'habitat', 'water']) assert.deepEqual(row[key], saved[key])
    assert.equal(row.climate[0], snapshot.h)
    assert.deepEqual(row.climate.slice(2, 4), saved.climate.slice(2, 4))
    slots.add(row.climate[1])
    observations++
  }
}
assert.equal(observations, 2613)
assert.equal(slots.size, 6)
// All positions in this archive are within the original 256 by 256 square.
for (const [id, who, sale, elevation, until, t, stock] of last.plots) {
  assert(id >= 0 && id < 65536)
  const { surface, habitat, water } = visible.get(id)
  const [corners, h, relief, kind, shore, category, forest, vein] = surface
  assert.equal(category, elevation)
  const ground = [corners, h, relief, kind, shore, forest, vein]
  const record = [ground, habitat, water.slice(1), stock, until, who, sale, elevation, t]
  const encoded = registry.createType('(' + plot + ',[i32;4])', [record, water[0]]).toHex()
  assert.deepEqual(cells.get(id), [
    String((id % 256) - 128), String(Math.floor(id / 256) - 128), encoded.slice(2),
  ], 'World mismatch at coordinate key ' + id)
}
console.log({
  replies,
  rounds: rounds.length,
  seedPairs: seeds.size,
  receipts: sealed.reduce((n, r) => n + r.orders.length, 0),
  samples: samples.size,
  cells: cells.size,
  observations,
  slots: slots.size,
})
