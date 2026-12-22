import test from 'node:test'
import assert from 'node:assert/strict'
import { advancingHeads, pins } from '../scripts/static-game.mjs'
import { VARA_LOCAL, VARA_MAINNET, VARA_TESTNET } from '../dist/config.js'
import { neighborhoodCode } from '../dist/neighborhood.js'

test('static game preflight needs advancing finality and always releases the subscription', async () => {
  const head = (n) => ({ genesisHash: VARA_TESTNET, finalizedHeight: n, finalizedHash: 'hash' + n })
  let closed = 0
  const run = (...heads) =>
    advancingHeads((show) => {
      for (const status of heads) show(status)
      return () => closed++
    }, VARA_TESTNET)
  assert.deepEqual(await run(head(8), head(8), head(6), head(10)), [8, 10])
  await assert.rejects(run(null), /FINALITY_UNAVAILABLE/)
  await assert.rejects(run(head(8), head(8), null), /FINALITY_UNAVAILABLE/)
  await assert.rejects(
    run(head(8), { ...head(9), genesisHash: VARA_LOCAL }),
    /FINALITY_UNAVAILABLE/,
  )
  await assert.rejects(run(head(8), { ...head(8), finalizedHeight: 9 }), /FINALITY_HASH/)
  assert.equal(closed, 5)
})

test('public build consumes only deployment metadata and approved code', () => {
  const input = {
    rpc: 'wss://rpc.example',
    genesis: VARA_TESTNET,
    world: '0x' + '11'.repeat(32),
    registry: '0x' + '22'.repeat(32),
    message: '0x' + '44'.repeat(32),
    project: '0x' + '33'.repeat(32),
    block: 1,
    index: 0,
  }
  const { source, endpoint } = pins(input)
  assert(source.includes(neighborhoodCode))
  assert.equal(endpoint.message, input.message)
  assert.equal(endpoint.environment, 'test')
  for (const bad of [
    { genesis: VARA_MAINNET },
    { genesis: VARA_LOCAL },
    { secret: 'x' },
    { world: input.registry },
    { message: input.world },
    { message: undefined },
    { index: -1 },
    { rpc: 'ws://rpc.example' },
  ])
    assert.throws(() => pins({ ...input, ...bad }))
})
