// Diagnostic per-view deltas on one warmed DEV connection. Activation and WebSocket
// setup are outside these intervals. Never extrapolate these to a workload budget.
import assert from 'node:assert/strict'
import { mapReader } from '../dist/foundationMap.js'
import { publicViews } from '../dist/foundationViews.js'
import { councilViews, verifyCouncil } from '../dist/foundationCouncil.js'

export async function measureReads(reg, client, pin, hash) {
  verifyCouncil(reg, pin, client)
  const metrics = {}
  async function sample(name, query) {
    const before = { ...reg.ws.stats.total }
    const value = await query()
    const after = reg.ws.stats.total
    assert.equal(after.errors, before.errors)
    assert.equal(after.timeout, before.timeout)
    const requests = after.requests - before.requests - (after.cached - before.cached)
    const received = after.bytesRecv - before.bytesRecv
    assert(requests > 0 && received > 0)
    metrics[name] = { requests, received }
    return value
  }
  const frame = await client.snapshot(hash)
  const map = await sample('map', () => mapReader(client)(frame))
  const center = map.centers[0]
  const views = publicViews(client, (at) => {
    assert.equal(at, hash)
    return frame
  })
  const [district, lines] = await sample('district', () =>
    Promise.all([views.people(map, [center]), views.messages(hash, center)]),
  )
  assert(district.length <= map.population && lines.length <= 8)
  const [weather, surface] = await sample('detail', () =>
    Promise.all([views.conditions(hash, center), views.surface(hash, center)]),
  )
  assert(surface && weather?.sky.height === map.block)
  const view = councilViews(client, reg, pin)
  const project = await sample('council', () => view.snapshot(hash))
  assert(project.finance && project.funds && project.governance)
  assert.equal(project.gear, map.block)
  assert.equal(project.population, map.population)
  assert.equal(project.count, map.plots.length)
  const cold = await client.snapshot(hash)
  const detail = publicViews(client, () => cold)
  const uncached = await sample('detailCold', () =>
    Promise.all([detail.conditions(hash, center), detail.surface(hash, center)]),
  )
  assert.deepEqual(uncached, [weather, surface])
  if (map.plots.length <= 256) {
    assert.equal(metrics.detail.requests + 1, metrics.detailCold.requests)
    assert(metrics.detail.received < metrics.detailCold.received)
  }
  console.log('Read diagnostics', JSON.stringify({ hash, block: map.block, metrics }))
}
