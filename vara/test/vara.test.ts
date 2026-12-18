import { test } from 'node:test'
import assert from 'node:assert/strict'
import { VaraReader, VARA_MAINNET, VARA_LOCAL } from '../src/index.js'

const head = '0x' + 'a'.repeat(64)
const fixture: Record<string, unknown> = {
  chain_getBlockHash: VARA_MAINNET,
  system_chain: 'Vara Network',
  system_properties: { tokenSymbol: 'VARA', tokenDecimals: 12 },
  chain_getFinalizedHead: head,
  chain_getHeader: { number: '0xff' },
}
function reader(changes: Record<string, unknown> = {}, expected = VARA_MAINNET) {
  const data = { ...fixture, ...changes }
  return new VaraReader(undefined, expected, async (_, options) => {
    const calls = JSON.parse(String(options?.body)) as {
      id: number
      method: string
      params: unknown[]
    }[]
    return Response.json(
      calls.reverse().map(({ id, method, params }) => {
        if (method === 'chain_getHeader') assert.deepEqual(params, [head])
        if (method === 'chain_getBlockHash') assert.deepEqual(params, [0])
        return { id, jsonrpc: '2.0', result: data[method] }
      }),
    )
  })
}
test('local development rejects mainnet and requires 12-decimal TVARA', async () => {
  const local = { chain_getBlockHash: VARA_LOCAL, system_chain: 'Development' }
  await assert.rejects(reader({}, VARA_LOCAL).status(), /genesis/)
  await assert.rejects(reader(local, VARA_LOCAL).status(), /metadata/)
  const system_properties = { tokenSymbol: 'TVARA', tokenDecimals: 12 }
  const status = await reader({ ...local, system_properties }, VARA_LOCAL).status()
  assert.equal(status.symbol, 'TVARA')
})
test('map unordered responses by ID and read the finalized header', async () => {
  const status = await reader().status()
  assert.equal(status.finalizedHash, head)
  assert.equal(status.finalizedHeight, 255)
  assert.equal(status.symbol, 'VARA')
})
test('reject unexpected networks and incomplete replies', async () => {
  await assert.rejects(reader({ chain_getBlockHash: head }).status(), /genesis/)
  await assert.rejects(reader({ chain_getHeader: null }).status(), /RPC/)
  await assert.rejects(reader({ chain_getHeader: { number: '0xgg' } }).status(), /header/)
})
test('reject insecure remote RPC URLs', () => {
  assert.throws(() => new VaraReader('http://example.org'), /HTTPS/)
})
