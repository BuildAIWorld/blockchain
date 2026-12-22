// Offline checks for the two disposable worlds. Only decoded rows are replayed.
// No test code IDs or deployment addresses are accepted by the SDK.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { TypeRegistry } from '@polkadot/types'
import { deployedCode } from '../dist/foundationHeaders.js'
import { foundationAbi } from '../dist/foundation.js'
import { publicViews } from '../dist/foundationViews.js'
import { VARA_LOCAL } from '../dist/config.js'
import { charge } from './trace.mjs'
import { size } from './budget.mjs'

const registry = new TypeRegistry()
const indexCode = '0x342e14ed1e4f671ae90c091ca63ede94dff35a28f403d0a7d18fdf89f10b0085'
const request = '(u128,u64,(u64,u64),(u16,Vec<u8>),(u64,u32,u16,u8,u32),(u32,u32))'

// Reconstruct only the successful pages. No network or subscription overhead
// can be derived from the encoded return value.
async function replay(frame, peers, block) {
  const { hash, zone, rows, version } = frame
  const bytes = []
  const snapshot = {
    read(role, key, type, [x, z, after]) {
      assert.deepEqual(
        [role, key, x, z, after],
        [4, 'Neighborhood.District', ...zone, 32 * bytes.length],
      )
      const page = [version, rows.length, rows.slice(after, after + 32)]
      bytes.push(registry.createType(type, page).encodedLength)
      return page
    },
  }
  const views = publicViews({ peers, encode: (_, args) => args }, (at) => {
    assert.equal(at, hash)
    return snapshot
  })
  const people = await views.people({ at: hash, population: 33, block }, [rows[0][1], rows[1][1]])
  assert.deepEqual(
    people.map((p) => [p.serial, p.id, p.revision, p.updated, p.name, p.model, p.gender]),
    rows,
  )
  assert.equal(bytes.length, 2)
  return bytes
}

async function check(rows, profile) {
  const env = rows[0]
  assert.equal(env.chain, VARA_LOCAL)
  const find = (kind) => rows.filter((r) => r.kind === kind)
  const ready = find('ready')
  assert.equal(ready.length, 1)
  assert.equal(ready[0].abi, foundationAbi(deployedCode.map((p) => p.codeId)))
  const peers = ready[0].programs
  assert.equal(peers.length, 10)
  const programs = find('instrumentation')
  const all = find('transaction')
  assert.deepEqual(
    all.map((r) => r.action),
    [...Array(10).fill('upload'), 'attest', 'activate', 'initial-stock', ...Array(4).fill('move')],
  )
  assert.equal(new Set(all.map((r) => r.hash)).size, all.length)
  const bootstrap = all.slice(0, 13).map((r) => charge(r, env.gasPrice))
  assert(bootstrap.every((r) => r.residual === '0'))
  const bootstrapGas = bootstrap.reduce((sum, r) => sum + r.paidGas, 0)
  const bootstrapMessages = bootstrap.reduce((sum, r) => sum + r.messages, 0)
  assert.deepEqual(
    programs.map((p) => p.id),
    peers,
  )
  assert.equal(new Set(peers).size, 10)
  for (const [role, p] of programs.entries()) {
    assert.equal(
      p.codeId,
      role === 4 && profile === 'indexed' ? indexCode : deployedCode[role].codeId,
    )
    const tx = all[role]
    assert.deepEqual([tx.id, tx.codeId, tx.bytes], [p.id, p.codeId, p.bytes])
    assert.equal(p.limit, env.limit.codeLen)
    assert.equal(p.bytes, p.meta.originalCodeLen)
    assert.equal(p.instrumented, p.meta.instrumentationStatus.instrumented.codeLen)
    assert(size(p).raw && size(p).instrumented)
  }
  const frames = find('district')
  const moves = find('district-move')
  const transactions = all.slice(13)
  assert.deepEqual([frames.length, moves.length, transactions.length], [5, 4, 4])
  assert.equal(new Set(frames.map((f) => f.hash)).size, 5)
  const origin = frames[0].rows[0][1]
  const bystanders = frames[0].rows.slice(1)
  assert.deepEqual(
    bystanders.map((r) => r[4]).sort(),
    Array.from({ length: 32 }, (_, i) => 'Guest' + i).sort(),
  )
  for (const [i, r] of bystanders.entries()) {
    assert(r[3] > 0)
    assert.deepEqual(r, [i + 2, origin, 0, r[3], r[4], 24, 0])
  }
  let scaleBytes
  for (const [i, f] of frames.entries()) {
    assert.deepEqual([f.profile, f.program, f.version], [profile, peers[4], 33 + i])
    assert.deepEqual(f.rows.slice(1), bystanders)
    const at = f.rows[0][3]
    assert.deepEqual(f.rows[0], [1, origin - (i % 2), i, at, 'Visitor', 24, 0])
    const bytes = await replay(f, peers, Math.max(...f.rows.map((row) => row[3])))
    if (!i) {
      scaleBytes = bytes
      continue
    }
    const tx = transactions[i - 1],
      move = moves[i - 1]
    const direction = (i - 1) % 2
    const { simulated, ...cost } = charge(tx, env.gasPrice)
    assert.equal(simulated, undefined)
    assert(at > frames[i - 1].rows[0][3])
    assert.deepEqual(bytes, scaleBytes)
    assert.deepEqual(
      [tx.hash, move.hash, move.nonce, move.profile],
      [f.hash, f.hash, i + 1, profile],
    )
    assert.deepEqual(move.cost, cost)
    assert.deepEqual(
      [cost.messages, cost.residual, cost.gearBlock, tx.value],
      [6, '0', at, '100000000'],
    )
    assert.deepEqual(move.receipt, [23, 2, 0, [], 100000000, 0, 1])
    const args = registry.createType(request, '0x' + tx.params)
    const until = args[4][4].toNumber()
    assert(until > at)
    assert.equal(
      args.toHex(),
      registry
        .createType(request, [
          i + 1,
          1,
          [origin - direction, i - 1],
          [1, [direction]],
          [1, 1, 1, 1, until],
          [0, 1],
        ])
        .toHex(),
    )
    assert.equal(args.toHex(), '0x' + tx.params)
    const queued = tx.events.filter(([name]) => name === 'MessageQueued')
    assert.equal(queued.length, 1)
    const signer = all[0].events.find(([name]) => name === 'MessageQueued')[1][1]
    assert.deepEqual(queued[0][1].slice(1, 3), [signer, peers[4]])
  }
  const { codeId, bytes, instrumented } = programs[4]
  return {
    profile,
    bootstrapGas,
    bootstrapMessages,
    codeId,
    bytes,
    instrumented,
    origin,
    scaleBytes,
    gas: moves.map((m) => m.cost.paidGas),
  }
}

export async function districtReport(rows) {
  const starts = rows.flatMap((r, i) => (r.kind === 'environment' ? [i] : []))
  assert.equal(starts.length, 2)
  assert.equal(starts[0], 0)
  assert.deepEqual(rows[0], rows[starts[1]])
  const standard = await check(rows.slice(0, starts[1]), 'standard')
  const indexed = await check(rows.slice(starts[1]), 'indexed')
  // Guest transactions may finalize in different orders. A two-digit name can
  // fall on either page. Both pages together contain the same names.
  const total = (r) => r.scaleBytes[0] + r.scaleBytes[1]
  assert.equal(total(standard), total(indexed))
  return { standard, indexed }
}
if (import.meta.main) {
  const rows = readFileSync(process.argv[2], 'utf8')
    .trim()
    .split(/\r?\n/)
    .map((s) => JSON.parse(s))
  console.log(JSON.stringify(await districtReport(rows), null, 2))
}
