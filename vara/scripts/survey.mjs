// ABI 44: the same window and seed checks for deployment, inspection and archived rounds.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'

const zero = '0x' + '00'.repeat(32)
const hash = (domain, ...parts) => {
  const h = createHash('blake2s256').update(domain)
  for (const part of parts) {
    if (Buffer.isBuffer(part)) h.update(part)
    else {
      assert.match(part, /^0x[0-9a-f]{64}$/)
      h.update(Buffer.from(part.slice(2), 'hex'))
    }
  }
  return '0x' + h.digest('hex')
}

export function surveyTiming(value = [4, 4, 8]) {
  assert(Array.isArray(value) && value.length === 3)
  assert(value.every((v) => Number.isSafeInteger(v) && v > 0 && v <= 0xffffffff))
  assert(value[1] >= 2 && value[0] + value[1] + 1 + value[2] <= 0xffffffff)
  return value
}

export function surveySeeds(world, round, journey, first, last, activity) {
  assert(Number.isInteger(round) && round >= 0 && round <= 0xffffffff)
  assert(first && last && first[0] < last[0])
  assert(first[2] !== zero && last[2] !== zero)
  const id = Buffer.alloc(4)
  id.writeUInt32LE(round)
  const draw = hash('MAW/map/43', world, id, journey, first[2], last[2])
  return [draw, hash('MAW/terrain/43', draw, activity)]
}

export function checkArchive(peers, world, round, journal, sample, timing) {
  const [deadline, closed, rule, , draw] = journal
  const [activity, events, motion, first, last] = sample
  const [[start, reveal, version], rows, digest, , , terrain] = activity
  const [, observation, grace] = surveyTiming(timing)
  assert.deepEqual([start, reveal, version], [deadline + 1, deadline + observation + 1, rule])
  let j = zero, x = zero
  const seen = new Set()
  for (const [id, at] of events) {
    assert(at >= start && at < reveal && !seen.has(id))
    seen.add(id)
    j = hash(Buffer.alloc(0), j, id)
  }
  assert(rows.length <= 64)
  for (const [i, row] of rows.entries()) {
    const [index, source, kind, id, , , at, received, result] = row
    assert(index === i && at >= start && at <= received && received < reveal)
    assert([1, 2, 3, 4].includes(kind) && source === peers[kind === 1 ? 3 : 5])
    const key = [source, kind, id].join('/')
    assert(!seen.has(key))
    seen.add(key)
    x = hash('MAW/activity/2', x, source, Buffer.of(kind), id, result)
  }
  assert.deepEqual([j, x], [motion, digest])
  if (first) assert.equal(first[0], start)
  if (last) assert.equal(last[0], reveal - 1)
  if (draw) {
    assert(closed >= reveal && closed < reveal + grace)
    const [seed, land] = surveySeeds(world, round, j, first, last, x)
    assert.deepEqual([draw, terrain], [[seed, last[1]], land])
  } else {
    assert(closed >= reveal + grace)
    assert.equal(terrain, null)
  }
}

export async function genesisEvidence({ read, encode }, at, timing) {
  const [, k] = surveyTiming(timing)
  const arg = encode('u32', 0)
  const [count, digest, first, last] = await read(4, 'Rounds.Inputs',
    '(u32,H256,Option<(u32,u32,H256)>,Option<(u32,u32,H256)>)', arg, at)
  const summary = await read(4, 'WorldActivity.Summary',
    'Option<(u8,u32,u32,u32,u32,H256,u32,u32,Option<H256>)>', arg, at)
  const [seed, terrain] = surveySeeds(zero, 0, zero, first, last, zero)
  assert.deepEqual([count, digest, last[0]], [0, zero, first[0] + k - 1])
  assert.deepEqual(summary, [3, first[0], last[0] + 1, 1, 0, zero, 0, 0, terrain])
  return { first, last, seed, terrain }
}

// Storage.Record packs internal keys as u64 even though the public map uses points.
const extra = '((u32,u32,u32),Vec<(u32,H256,u8,H256,(H256,u128),u64,u32,u32,H256)>,H256,u32,u32,Option<H256>)'
const snap = 'Option<(u32,u32,H256)>'
export const sampleType = '(' + [extra, 'Vec<(H256,u32,u64,u64,u64,u128)>', 'H256', snap, snap].join(',') + ')'

// Decode only the synthetic Rust test export. The DEV reader resolves real actors from the journal.
if (import.meta.main) {
  assert.deepEqual(process.argv.slice(2), ['--native'])
  const { readFileSync } = await import('node:fs')
  const { TypeRegistry } = await import('@polkadot/types')
  const lines = readFileSync(0, 'utf8').split('\n').filter(row => row.startsWith('Autonomous44 '))
  assert.equal(lines.length, 1)
  const hex = '0x' + lines[0].split(' ')[1]
  const journalType = '(u32,u32,u32,Vec<(u64,H256,u128)>,Option<(H256,u32)>)'
  const type = ['H256', 'Vec<u64>', 'H256', 'H256', sampleType, journalType, sampleType,
    'Vec<(u64,[u8;46])>', '[u64;2]']
  const record = new TypeRegistry().createType('(' + type.join(',') + ')', hex)
  assert.equal(record.toHex(), hex)
  const [world, centers, seed, terrain, genesis, journal, evidence, rows, generated] = record.toJSON()
  const peers = Array(11).fill(zero)
  peers[5] = '0x' + '06'.repeat(32)
  const survey = surveyTiming()
  const [, , , first, last] = genesis
  assert.deepEqual(surveySeeds(zero, 0, zero, first, last, zero), [seed, terrain])
  assert.equal(genesis[0][5], terrain)
  checkArchive(peers, world, 1, journal, evidence, survey)
  assert.equal(rows.length, 145)
  const rounds = [{ r: 0, first, last, seed, terrain }, { r: 1, journal, evidence, timing: survey }]
  console.log('Replay44', JSON.stringify({ h: 'native', origin: [8, 6], centers, total: rows.length,
    cap: 400000000, rows, rounds, generated, peers, world, survey }))
}
