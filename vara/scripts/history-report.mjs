// A ten-program diagnostic with a resident already handed over twice.
// This is a different initial state from the paired, fresh-world move benchmark.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { blake2AsHex } from '@polkadot/util-crypto'
import { hexToU8a, stringToU8a, u8aConcat } from '@polkadot/util'
import { trialCode, checkStackMetadata } from './stack-boundary.mjs'
import { deployedCode } from '../dist/foundationHeaders.js'
import { dispatchReport, matchBlock, comparePages, journals } from './dispatch-report.mjs'
import { series, stats } from './commute-report.mjs'
import { charge } from './trace.mjs'

export function reconcileExpiry(tx, block, prior, journal, roles, gasPrice, walletIndex) {
  assert.equal(block.number, prior.number + 1)
  assert.equal(block.gearHeight, Number(tx.gearHeight) + 600)
  const [message, payer] = tx.events.find(([key]) => key === 'MessageQueued')[1]
  // Gear 2.2.1 MessageIdExt::generate_outgoing, local nonce zero.
  const timer = blake2AsHex(
    u8aConcat(stringToU8a('outgoing'), hexToU8a(message), new Uint8Array(4)),
  )
  assert.equal(timer, journal.timer)
  const stage = matchBlock(block, journal, roles)
  const fee = tx.balances.find(
    ([name, [, amount]]) => name === 'Deposit' && BigInt(amount) === BigInt(tx.fee),
  )[1][0]
  const reserved = BigInt(charge(tx, gasPrice).residual)
  assert(reserved > 0n)
  let refund = 0n,
    paid = 0n
  for (const [name, [from, to, value]] of block.events) {
    if (name !== 'Transfer' || from !== tx.bank) continue
    assert(to === payer || to === fee)
    if (to === payer) refund += BigInt(value)
    else paid += BigInt(value)
  }
  for (const i of [0, 1])
    assert.equal(
      BigInt(block.balances[i]) - BigInt(prior.balances[i]),
      i === walletIndex ? refund : 0n,
    )
  assert.equal(refund + paid, reserved)
  assert.equal(paid, BigInt(stage.gas + stage.timerGas) * BigInt(gasPrice))
  return {
    height: block.number,
    payer,
    reserved: String(reserved),
    refund: String(refund),
    paid: String(paid),
    stage,
  }
}

const stages = ['world', 'resident', 'world', 'world', 'resident', 'world']

// Gear 2.2.1 LazyPagesCosts includes upload_page_data in both write rates.
// Exclude storage loads and host calls for which these signals give no evidence.
export function signalCost({ costs, reads, writes }, pages) {
  assert.deepEqual(costs, [28491385, 136879318, 112233270])
  for (const list of [reads, writes]) {
    assert.equal(list.length, new Set(list).size)
    assert(list.every((p) => Number.isInteger(p) && p >= 0 && p < 262144))
  }
  assert.deepEqual(
    writes.toSorted((a, b) => a - b),
    pages,
  )
  const after = writes.filter((p) => reads.includes(p)).length
  const readOnly = reads.length - after
  const direct = writes.length - after
  const gas = reads.length * costs[0] + direct * costs[1] + after * costs[2]
  return { readOnly, direct, after, gas }
}

function signalSummary(moves) {
  const all = moves.flatMap((m) => m.signals)
  const byMove = moves
    .filter((m) => m.index >= 5)
    .map(({ calls, signals, gas }) => {
      const pageGas = signals.reduce((sum, s) => sum + s.gas, 0)
      const entry = calls.reduce((sum, c) => sum + c.entry, 0)
      const controlAndReplies = [1, 2, 4, 5].reduce((sum, i) => sum + calls[i].gas, 0)
      return { pageGas, entry, remainder: gas - entry - pageGas, controlAndReplies }
    })
  return {
    counts: Object.fromEntries(
      ['direct', 'after', 'readOnly'].map((k) => [k, all.reduce((sum, s) => sum + s[k], 0)]),
    ),
    samples: Object.fromEntries(
      Object.keys(byMove[0]).map((k) => {
        const values = byMove.map((m) => m[k])
        return [
          k,
          { min: Math.min(...values), ...stats(values), total: values.reduce((a, b) => a + b, 0) },
        ]
      }),
    ),
  }
}
export function rounds(moves) {
  return [1, 2, 3].map((round) => {
    const samples = moves.filter((m) => m.round === round && m.index >= 5)
    assert.equal(samples.length, 30)
    const dispatches = stages.map((role, i) => ({
      role,
      gas: stats(samples.map((m) => m.calls[i].gas)),
      totalGas: samples.reduce((sum, m) => sum + m.calls[i].gas, 0),
      pages: stats(samples.map((m) => m.calls[i].pages.length)),
    }))
    return {
      round,
      dispatches,
      pageVisits: stats(samples.map((m) => m.calls.reduce((sum, c) => sum + c.pages.length, 0))),
      entry: stats(samples.map((m) => m.calls.reduce((sum, c) => sum + c.entry, 0))),
    }
  })
}

export function historyReport(rows, stack = false) {
  const all = (kind) => rows.filter((r) => r.kind === kind)
  const byHash = (kind, key) => {
    const entries = all(kind)
    const map = new Map(entries.map((r) => [r[key], r]))
    assert.equal(entries.length, map.size)
    return map
  }
  const [env] = all('environment')
  const [ready] = all('ready')
  if (stack) {
    checkStackMetadata(all('instrumentation'))
    for (const snapshot of all('pages')) {
      for (const role of [3, 4]) {
        const ids = snapshot.programs[role].pages.map((p) => p.id)
        assert(ids.every((p) => p >= 4) && ids.includes(5))
      }
    }
  }
  const actors = (stack ? trialCode : deployedCode).map(({ pkg, codeId }, i) => ({
    pkg,
    codeId,
    address: ready.programs[i],
  }))
  const roles = new Map(actors.map(({ address, pkg }) => [address, pkg]))
  const logs = byHash('journal', 'hash')
  const pages = byHash('pages', 'at')
  const at = rows.findIndex((r) => r.kind === 'checked')
  assert(at > 0)
  const setup = rows.slice(0, at + 1)
  const setupBlocks = new Set(setup.filter((r) => r.kind === 'pages').map((r) => r.at))
  const initial = dispatchReport(
    [...setup, ...all('journal').filter((j) => setupBlocks.has(j.hash))],
    stack,
  )
  for (const hash of setupBlocks) {
    pages.delete(hash)
    logs.delete(hash)
  }
  const start = all('start')[0]
  assert.deepEqual(rows[at].control, [start.owner, 3])
  assert.equal(start.c, rows[at].c)
  const relevant = new Set([
    'environment',
    'instrumentation',
    'start',
    'verified',
    'failure',
    'complete',
  ])
  const summary = series(
    rows.filter((r) => relevant.has(r.kind) || (r.action === 'move' && r.kind === 'transaction')),
    'history',
    stack,
  )
  let last = setup.filter((r) => r.kind === 'pages').at(-1)
  const delta = (hash, action) => {
    const next = pages.get(hash)
    assert.equal(next.action, action)
    const result = comparePages(last, next, actors)
    pages.delete(hash)
    last = next
    return result
  }
  const transactions = all('transaction')
    .filter((t) => t.action === 'move')
    .toSorted((a, b) => a.nonce - b.nonce)
  const moves = transactions.map((tx) => {
    const j = logs.get(tx.hash)
    const { calls, gas } = matchBlock(tx, j, roles)
    assert.equal(gas, charge(tx, env.gasPrice).paidGas)
    assert.deepEqual(
      calls.map((c) => c.role),
      stages,
    )
    assert.deepEqual(
      calls.map((c) => c.type),
      ['Handle', 'Handle', 'Reply', 'Handle', 'Handle', 'Reply'],
    )
    assert.equal(j.calls[0].id, j.calls[3].id)
    assert(calls.every((c) => c.pages && c.entry > 0 && !c.failed))
    const signals = calls.map((c, i) => {
      const cost = signalCost(j.calls[i].signals, c.pages)
      assert(c.entry + cost.gas <= c.gas)
      if (stack) {
        assert(c.pages.includes(5) && c.pages.every((p) => p >= 4))
        assert(j.calls[i].signals.reads.every((p) => p >= 4))
      }
      return cost
    })
    logs.delete(tx.hash)
    const changes = delta(tx.hash, 'move')
    assert(Object.keys(changes).every((k) => k === 'world' || k === 'resident'))
    return { nonce: tx.nonce, round: tx.round, index: tx.index, calls, gas, changes, signals }
  })
  if (stack) {
    for (const kind of ['checkpoint', 'restored', 'postExpiry']) assert.equal(all(kind).length, 1)
    const [checkpoint] = all('checkpoint'),
      [restored] = all('restored')
    assert.deepEqual(checkpoint.programs, last.programs)
    assert.deepEqual(restored.programs, checkpoint.programs)
    assert.deepEqual(restored.position, all('verified').find((v) => v.nonce === 204).position)
    assert.deepEqual(all('postExpiry')[0].position, restored.position)
  }
  const changes = moves.flatMap(({ nonce, changes, calls }) =>
    Object.entries(changes)
      .filter(([, d]) => d.added.length || d.removed.length)
      .map(([role, d]) => ({
        nonce,
        role,
        ...d,
        firstAccess: d.added.map(
          (id) => 1 + calls.findIndex((c) => c.role === role && c.pages.includes(id)),
        ),
      })),
  )
  const offers = setup.filter(
    (r) => r.kind === 'transaction' && r.action === 'Residents.Handover' && BigInt(r.value) > 0n,
  )
  assert.equal(offers.length, 2)
  assert.equal(all('expired').length, 1, 'incomplete expiry observation')
  const [end] = all('expired')
  assert.deepEqual(end.controller, [start.owner, 3])
  assert.deepEqual(
    end.due,
    offers.map((t) => Number(t.gearHeight) + 600),
  )
  const blocks = all('expiry').toSorted((a, b) => a.number - b.number)
  assert.equal(blocks[0].gearHeight, end.due[0] - 1)
  assert(blocks.at(-1).gearHeight >= end.due[1] + 3)
  for (let i = 1; i < blocks.length; i++) assert.equal(blocks[i].number, blocks[i - 1].number + 1)
  const expiry = offers.map((tx, i) => {
    const index = blocks.findIndex((b) => b.gearHeight === end.due[i])
    assert(index > 0)
    const b = blocks[index]
    const result = reconcileExpiry(
      tx,
      b,
      blocks[index - 1],
      logs.get(b.hash),
      roles,
      env.gasPrice,
      i,
    )
    logs.delete(b.hash)
    return { ...result, changes: delta(b.hash, 'expiry') }
  })
  assert.equal(pages.size, 0)
  assert.equal(logs.size, 0)
  const groups = rounds(moves)
  const growth = groups[2].dispatches.map(({ role, totalGas }, i) => ({
    role,
    delta: totalGas - groups[0].dispatches[i].totalGas,
  }))
  return {
    ...(stack ? { stack: true, restart: all('restored')[0].position } : {}),
    initialGas: initial.reduce((sum, a) => sum + a.charged, 0),
    summary,
    signals: signalSummary(moves),
    rounds: groups,
    growth,
    changes,
    expiry,
  }
}
// Both sides independently validate the exact signed request and the six dispatches.
// World commitments select different origins. Compare the same relative walk and price.
export function compareStack(original, trial) {
  const a = historyReport(original)
  const b = historyReport(trial, true)
  const get = (rows, kind) => rows.find((r) => r.kind === kind)
  assert.deepEqual(get(original, 'environment'), get(trial, 'environment'))
  assert.equal(get(original, 'ready').abi, get(trial, 'ready').abi)
  const left = get(original, 'start'),
    right = get(trial, 'start')
  assert.equal(left.owner, right.owner)
  assert.notEqual(left.program, right.program)
  const moves = (rows) =>
    rows.filter((r) => r.kind === 'verified').toSorted((x, y) => x.nonce - y.nonce)
  const x = moves(original),
    y = moves(trial)
  const savings = []
  for (const [i, v] of x.entries()) {
    const w = y[i]
    assert.deepEqual(v.trip[0], w.trip[0])
    assert.deepEqual(v.trip[5], w.trip[5])
    assert.deepEqual(v.business, w.business)
    assert.equal(v.cost.fee, w.cost.fee)
    if (i % 35 >= 5) savings.push(v.cost.paidGas - w.cost.paidGas)
  }
  const byStage = stages.map((role, i) => {
    const total = (report) => report.rounds.reduce((sum, r) => sum + r.dispatches[i].totalGas, 0)
    return { role, saving: total(a) - total(b) }
  })
  const total = savings.reduce((sum, v) => sum + v, 0)
  assert.equal(
    byStage.reduce((sum, d) => sum + d.saving, 0),
    total,
  )
  return {
    centers: [left.c, right.c],
    original: a.summary.gas,
    trial: b.summary.gas,
    count: savings.length,
    total,
    min: Math.min(...savings),
    max: Math.max(...savings),
    byStage,
    p50Ratio: b.summary.gas.p50 / a.summary.gas.p50,
    p95Ratio: b.summary.gas.p95 / a.summary.gas.p95,
    pageSignalSaving: a.signals.samples.pageGas.total - b.signals.samples.pageGas.total,
    otherSaving: a.signals.samples.remainder.total - b.signals.samples.remainder.total,
    entrySaving: a.signals.samples.entry.total - b.signals.samples.entry.total,
  }
}
if (import.meta.main && process.argv[2] === '--compare-stack') {
  assert.equal(process.argv.length, 5)
  const load = (name) =>
    readFileSync(name, 'utf8')
      .trim()
      .split(/\r?\n/)
      .map((s) => JSON.parse(s))
  console.log(JSON.stringify(compareStack(load(process.argv[3]), load(process.argv[4])), null, 2))
} else if (import.meta.main) {
  const stack = process.argv[2] === '--stack'
  const inputs = process.argv.slice(stack ? 3 : 2)
  assert(inputs.length === 1 || inputs.length === 2)
  const rows = readFileSync(inputs[0], 'utf8')
    .split(/\r?\n/)
    .filter((s) => s.startsWith('M004 ') || s.startsWith('{"kind":'))
    .map((s) => JSON.parse(s.replace(/^M004 /, '')))
  if (inputs[1]) {
    const hashes = new Set(
      rows.filter((r) => r.kind === 'pages' && r.action !== 'ready').map((r) => r.at),
    )
    const blocks = new Set(
      rows
        .filter((r) => r.kind === 'transaction' && r.action === 'move')
        .map((r) => Number(r.gearHeight)),
    )
    rows.push(
      ...journals(readFileSync(inputs[1], 'utf8'), blocks).filter((j) => hashes.has(j.hash)),
    )
    historyReport(rows, stack)
    for (const r of rows) console.log(JSON.stringify(r))
  } else console.log(JSON.stringify(historyReport(rows, stack), null, 2))
}
