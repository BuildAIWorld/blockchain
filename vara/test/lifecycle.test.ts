import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  checkArchive,
  checkModule,
  validateModules,
  type ArchiveClaim,
  type lifecycle,
} from '../sdk/lifecycle.js'

const hash = (n: number) => '0x' + n.toString(16).repeat(64)
const claim: ArchiveClaim = {
  network: hash(1),
  source: hash(2),
  birth: hash(3),
  codes: [hash(4), hash(5)],
  emergency: hash(6),
  governance: hash(7),
  successor: hash(8),
  successorCode: hash(9),
  proposal: hash(10),
  digest: hash(11),
  height: 100,
}
const archive: Awaited<ReturnType<typeof lifecycle>> = {
  phase: 3,
  height: 101,
  emergency: claim.emergency,
  governance: claim.governance,
  pauses: [],
  notice: [claim.successor, claim.successorCode, claim.proposal, 80, 92, 1292],
  archive: [100, claim.digest],
}
test('module directory pins every field and never follows a notice as a successor', () => {
  const rows: Parameters<typeof validateModules>[0] = [
    [1, claim.source, claim.codes[0], 11, 8, 1, 5, null, null],
    [2, claim.birth, claim.codes[1], 11, 2, 2, 5, null, null],
  ]
  const validate = (data: typeof rows) =>
    validateModules(data, claim.source, claim.birth, claim.codes, 101, null)
  validate(rows)
  for (let i = 0; i < 2; i++)
    for (let k = 0; k < 9; k++) {
      const bad = structuredClone(rows)
      bad[i]![k] = typeof bad[i]![k] === 'number' ? 999 : hash(12)
      assert.throws(() => validate(bad))
    }
  assert.throws(() => validate(rows.slice(0, 1)))
})
test('halted modules preserve exits through draining, archive denies everything', () => {
  const active = {
    ...archive,
    phase: 0,
    archive: null,
    notice: null,
    pauses: [{ module: 5, start: 90, end: 102, reason: 'review' }],
  }
  checkModule(active, 2)
  assert.throws(() => checkModule(active, 5), /MODULE_PAUSED/)
  checkModule({ ...active, height: 102 }, 5)
  checkModule({ ...archive, phase: 2 }, 0)
  assert.throws(() => checkModule({ ...archive, phase: 2 }, 2), /WORLD_READ_ONLY/)
  assert.throws(() => checkModule(archive, 0), /WORLD_READ_ONLY/)
})
test('handoff evidence binds the decision, recipient, code, ledger digest and final height', () => {
  checkArchive(archive, claim)
  for (const field of [
    'governance',
    'emergency',
    'successor',
    'successorCode',
    'proposal',
    'digest',
  ]) {
    assert.throws(() => checkArchive(archive, { ...claim, [field]: hash(12) }))
  }
  for (const phase of [0, 1, 2]) assert.throws(() => checkArchive({ ...archive, phase }, claim))
  for (const height of [91, 1292, 105])
    assert.throws(() =>
      checkArchive({ ...archive, archive: [height, claim.digest] }, { ...claim, height }),
    )
  assert.throws(() => checkArchive({ ...archive, archive: null }, claim))
})

test('the ledger and forwarding endpoint must both match the pinned v12 deployment', () => {
  const rows: Parameters<typeof validateModules>[0] = [
    [1, claim.source, claim.codes[0], 12, 9, 1, 5, null, null],
    [2, claim.birth, claim.codes[1], 12, 3, 2, 5, null, null],
  ]
  const check = (version: number) =>
    validateModules(rows, claim.source, claim.birth, claim.codes, 101, null, version)
  check(12)
  assert.throws(() => check(11))
  rows[1]![4] = 2
  assert.throws(() => check(12))
})
