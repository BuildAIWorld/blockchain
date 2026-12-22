// Reconcile entry counters against one DEV schedule and the installed section sizes.
// Fixed reads and the allocation transition are observed fits, not extra charges.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { deployedCode } from '../dist/foundationHeaders.js'
import { trialCode } from './stack-boundary.mjs'
import { dispatchReport } from './dispatch-report.mjs'
import { compareStack, signalCost } from './history-report.mjs'
import { series, stats } from './commute-report.mjs'

const names = [
  'codeSection',
  'dataSection',
  'globalSection',
  'tableSection',
  'elementSection',
  'typeSection',
]
function natural(n) {
  assert(Number.isSafeInteger(n) && n >= 0)
  return n
}
const sum = (values) => natural(values.reduce((a, b) => a + natural(b), 0))

export function entryParts(program, rates, expanded) {
  const { sectionBytes, actual } = program
  assert.deepEqual(Object.keys(sectionBytes).sort(), names.toSorted())
  assert.deepEqual(Object.keys(rates.sections).sort(), names.toSorted())
  assert.equal(sectionBytes.typeSection, actual.typeSectionLen)
  const sections = sum(
    names.map((name) => natural(sectionBytes[name]) * natural(rates.sections[name])),
  )
  const readBytes = natural(actual.codeLen) * natural(rates.readPerByte)
  const fixed = 3 * natural(rates.read)
  const allocations = expanded ? sum([rates.read, rates.loadAllocations]) : 0
  return {
    fixed,
    readBytes,
    sections,
    allocations,
    entry: sum([readBytes, sections, fixed, allocations]),
  }
}

function walk(snapshot, rows, stack) {
  const { rates } = snapshot
  const select = (kind) => rows.filter((r) => r.kind === kind)
  assert.equal(select('environment').length, 1)
  assert.equal(select('ready').length, 1)
  const [env] = select('environment')
  for (const k of ['runtime', 'chain', 'version']) assert.equal(env[k], snapshot[k])
  assert.deepEqual(env.limit, snapshot.limits)
  const [ready] = select('ready')
  const units = select('instrumentation')
  const programs = new Map()
  for (const [i, unit] of units.entries()) {
    const p = snapshot.rows[i],
      code = (stack ? trialCode : deployedCode)[i]
    assert.equal(unit.id, ready.programs[i])
    assert.equal(unit.codeId, code.codeId)
    assert.equal(unit.bytes, code.bytes)
    assert.equal(unit.instrumented, p.actual.codeLen)
    assert.equal(unit.meta.staticPages, p.staticPages)
    programs.set(unit.id, p)
  }
  assert.equal(programs.size, 10)
  const journals = new Map(select('journal').map((j) => [j.hash, j]))
  assert.equal(journals.size, select('journal').length)
  const moves = select('transaction')
    .filter((tx) => tx.action === 'move')
    .toSorted((a, b) => a.nonce - b.nonce)
  const counters = {},
    expanded = new Set(),
    samples = []
  let skipped = 0
  const transitions = []
  function verify(hash, tx) {
    const journal = journals.get(hash)
    assert(journal)
    journals.delete(hash)
    const parts = []
    for (const [i, c] of journal.calls.entries()) {
      const p = programs.get(c.to)
      assert(p)
      if (c.initial === undefined) {
        assert(c.trap && c.limit === 0 && c.gas === 0 && c.type === 'Reply')
        skipped++
        continue
      }
      const cost = entryParts(p, rates, expanded.has(c.to))
      assert.equal(Math.min(c.limit, c.allowance) - c.initial, cost.entry, p.pkg + ' ' + hash)
      counters[p.pkg] = (counters[p.pkg] ?? 0) + 1
      // On these traces all programs start with two static 64 KiB pages.
      // Observe the first write past them *after* the executing dispatch.
      if (!expanded.has(c.to) && c.pages.some((id) => id >= 4 * p.staticPages)) {
        assert(tx)
        expanded.add(c.to)
        transitions.push({ pkg: p.pkg, nonce: tx.nonce, stage: i + 1, hash })
      }
      if (tx) {
        const pageGas = signalCost(c.signals, c.pages).gas
        parts.push({
          ...cost,
          pageGas,
          residual: natural(c.gas - cost.entry - pageGas),
          paid: c.gas,
        })
      }
    }
    if (tx && tx.index >= 5) {
      assert.equal(parts.length, 6)
      const totals = Object.fromEntries(
        Object.keys(parts[0]).map((k) => [k, sum(parts.map((v) => v[k]))]),
      )
      samples.push({
        ...totals,
        entryAndPages: totals.entry + totals.pageGas,
        afterEntry: totals.paid - totals.entry,
      })
    }
  }
  // Snapshots can arrive out of order. Use the validated business sequence.
  const pages = select('pages')
  assert.equal(pages[0].action, 'ready')
  for (const p of pages[0].programs) {
    const unit = programs.get(p.address)
    assert(p.pages.every((page) => page.id < 4 * unit.staticPages && page.bytes === 16384))
  }
  for (const p of pages)
    if (!['ready', 'fund-test-wallet', 'move', 'expiry'].includes(p.action)) verify(p.at)
  for (const tx of moves) verify(tx.hash, tx)
  for (const p of pages) if (p.action === 'expiry') verify(p.at)
  assert.equal(journals.size, 0)
  assert.equal(skipped, 5)
  if (moves.length) assert.equal(samples.length, 90)
  const measured = Object.fromEntries(
    Object.keys(samples[0] ?? {}).map((k) => {
      const values = samples.map((r) => r[k])
      return [k, { min: Math.min(...values), ...stats(values), total: sum(values) }]
    }),
  )
  return { counters, verified: sum(Object.values(counters)), skipped, transitions, measured }
}
export function entryReport(snapshot, short, history, stack, baseline) {
  assert.equal(snapshot.rows.length, deployedCode.length)
  for (const [i, p] of snapshot.rows.entries()) {
    const expected = deployedCode[i]
    assert.deepEqual([p.pkg, p.codeId, p.bytes], [expected.pkg, expected.codeId, expected.bytes])
  }
  dispatchReport(short)
  const comparison = compareStack(history, stack)
  const old = series(baseline, 'social')
  for (const k of ['runtime', 'chain', 'version']) assert.equal(baseline[0][k], snapshot[k])
  const ordinary = walk(snapshot, history, false)
  const trial = walk(snapshot, stack, true)
  assert.equal(ordinary.measured.paid.p95, comparison.original.p95)
  assert.equal(trial.measured.paid.p95, comparison.trial.p95)
  const units = snapshot.rows.map((p) => ({ pkg: p.pkg, ...entryParts(p, snapshot.rates, false) }))
  return {
    referenceP95: old.gas.p95,
    budget: Math.floor((old.gas.p95 * 105) / 100),
    units,
    short: walk(snapshot, short, false),
    ordinary,
    trial,
  }
}
if (import.meta.main) {
  assert.equal(process.argv.length, 7)
  const snapshot = JSON.parse(readFileSync(process.argv[2], 'utf8'))
  const traces = process.argv.slice(3).map((path) =>
    readFileSync(path, 'utf8')
      .trim()
      .split(/\r?\n/)
      .map((line) => JSON.parse(line)),
  )
  console.log(JSON.stringify(entryReport(snapshot, ...traces), null, 2))
}
