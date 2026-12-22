// Thresholds are project acceptance criteria. Only the node supplies runtime limits.
import assert from 'node:assert/strict'

export const mix = Object.freeze({
  move: 4000,
  moveAndRegister: 1500,
  harvest: 2000,
  prepare: 500,
  say: 1000,
  birth: 300,
  buy: 300,
  handover: 100,
  manufacture: 200,
  governance: 100,
})
export const hot = ['move', 'moveAndRegister', 'harvest', 'prepare', 'say']

// Keep the historical allocation for comparable uploads. A larger valid
// simulation can use the rest of the block. Never send a known underfunded call.
export function uploadGas(minimum, blockLimit) {
  for (const n of [minimum, blockLimit]) assert(Number.isSafeInteger(n) && n > 0)
  assert(minimum <= blockLimit, 'upload estimate exceeds node block Gas limit')
  return Math.min(blockLimit, Math.max(50000000000, minimum))
}

export function rawSize(bytes) {
  assert(Number.isSafeInteger(bytes) && bytes > 0)
  return { warning: bytes >= 200000, raw: bytes <= 220000 && bytes * 1000 <= 303604 * 725 }
}

export function size({ bytes, instrumented, limit }) {
  for (const x of [instrumented, limit]) assert(Number.isSafeInteger(x) && x > 0)
  assert(instrumented <= limit, 'instrumented code exceeds node codeLen')
  return {
    ...rawSize(bytes),
    remaining: limit - instrumented,
    headroom: 1 - instrumented / limit,
    instrumented: instrumented * 4 <= limit * 3,
  }
}

function percentile(list, field) {
  const sorted = list.map((row) => row[field]).sort((a, b) => a - b)
  const at = (rank) => sorted[Math.ceil((sorted.length * rank) / 100) - 1]
  return { p50: at(50), p95: at(95), max: at(100) }
}

export function summarize(rows) {
  // One invocation covers one load and input class. No dropping failed samples.
  const output = {}
  assert.equal(rows.length, hot.length * 3 * 35)
  const first = rows[0]
  for (const action of hot) {
    const samples = []
    for (let round = 1; round <= 3; round++) {
      const seen = new Set()
      for (const row of rows.filter((r) => r.action === action && r.round === round)) {
        const { index, gas, blocks, netBytes, success, load, scenario } = row
        assert(load && load === first.load && scenario && scenario === first.scenario)
        assert(Number.isInteger(index) && index >= 0 && index < 35 && !seen.has(index))
        seen.add(index)
        assert.equal(success, true)
        assert(Number.isSafeInteger(gas) && gas > 0)
        assert(Number.isSafeInteger(blocks) && blocks >= 0)
        assert(Number.isSafeInteger(netBytes))
        if (index >= 5) samples.push(row)
      }
      assert.equal(seen.size, 35, action + ' incomplete round ' + round)
    }
    output[action] = {
      gas: percentile(samples, 'gas'),
      blocks: percentile(samples, 'blocks'),
      netBytes: samples.reduce((sum, row) => sum + row.netBytes, 0),
    }
  }
  return output
}

export function compare(previous, current) {
  assert.equal(previous[0].load, current[0].load)
  assert.equal(previous[0].scenario, current[0].scenario)
  const a = summarize(previous)
  const b = summarize(current)
  const ratio = hot.reduce((sum, k) => sum + b[k].gas.p50 / a[k].gas.p50, 0) / hot.length
  return {
    ratio,
    median: ratio <= 0.85,
    tail: hot.every((k) => b[k].gas.p95 * 100 <= a[k].gas.p95 * 105),
    latency: hot.every((k) => b[k].blocks.p95 <= a[k].blocks.p95 + 1),
    storage: hot.every((k) => b[k].netBytes * 10 <= a[k].netBytes * (a[k].netBytes < 0 ? 10 : 11)),
    previous: a,
    current: b,
  }
}

// Each world has its own issuance cap, order numbers and startup costs.
// The input is the full trace reduced to final business outcomes, not samples.
export function total(worlds) {
  assert.equal(worlds.length, 100)
  const seen = new Set()
  let cost = 0n
  for (const { world, deploymentGas, rows } of worlds) {
    assert(/^0x[0-9a-f]{64}$/.test(world) && BigInt(world) > 0n && !seen.has(world))
    seen.add(world)
    assert(Number.isSafeInteger(deploymentGas) && deploymentGas > 0)
    cost += BigInt(deploymentGas)
    const left = new Map(Object.entries(mix).map(([name, n]) => [name, n / 100]))
    const ids = new Set(),
      items = new Set()
    for (const { id, action, gas, success, item } of rows) {
      assert(id && !ids.has(id) && left.get(action) > 0)
      assert.equal(success, true)
      assert(Number.isSafeInteger(gas) && gas > 0)
      if (action === 'manufacture') {
        assert(Number.isSafeInteger(item) && item > 0 && !items.has(item))
        items.add(item)
      }
      ids.add(id)
      left.set(action, left.get(action) - 1)
      cost += BigInt(gas)
    }
    assert([...left.values()].every((n) => n === 0))
  }
  return cost
}
