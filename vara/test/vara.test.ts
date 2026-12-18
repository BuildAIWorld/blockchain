import { test } from 'node:test'
import assert from 'node:assert/strict'
import { VaraReader, varaConfig, VARA_MAINNET, VARA_LOCAL, VARA_TESTNET } from '../sdk/index.js'

const head = '0x' + 'a'.repeat(64)
const fixture: Record<string, unknown> = {
  chain_getBlockHash: VARA_MAINNET,
  system_chain: 'Vara Network',
  system_properties: { tokenSymbol: 'VARA', tokenDecimals: 12 },
  chain_getFinalizedHead: head,
  chain_getHeader: { number: '0xff' },
}
function reader(changes: Record<string, unknown> = {}, network = 'main') {
  const data = { ...fixture, ...changes }
  return new VaraReader(varaConfig({ VARA_NETWORK: network }), async (_, options) => {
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
  await assert.rejects(reader({}, 'dev').status(), /genesis/)
  await assert.rejects(reader(local, 'dev').status(), /metadata/)
  const system_properties = { tokenSymbol: 'TVARA', tokenDecimals: 12 }
  const status = await reader({ ...local, system_properties }, 'dev').status()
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

test('dev by default, explicit profiles only, no legacy or insecure overrides', () => {
  const dev = varaConfig({ VARA_MAIN_RPC_URL: 'https://unused.example' })
  assert.equal(dev.environment, 'dev')
  assert.equal(dev.endpoint, 'http://127.0.0.1:9944')
  assert.equal(dev.genesis, VARA_LOCAL)
  assert.throws(() => varaConfig({ VARA_NETWORK: 'production' }))
  assert.throws(() => varaConfig({ VARA_RPC_URL: 'https://rpc.vara.network' }))
  assert.throws(
    () => varaConfig({ VARA_NETWORK: 'main', VARA_MAIN_RPC_URL: 'http://example.org' }),
    /HTTPS/,
  )
})
test('public testnet pins its own genesis and TVARA even with a custom endpoint', async () => {
  const testnet = varaConfig({ VARA_NETWORK: 'test', VARA_TEST_RPC_URL: 'https://test.example' })
  assert.equal(testnet.endpoint, 'https://test.example')
  assert.equal(testnet.genesis, VARA_TESTNET)
  await assert.rejects(reader({}, 'test').status(), /genesis/)
  const testChain = { chain_getBlockHash: VARA_TESTNET, system_chain: 'Vara Testnet' }
  await assert.rejects(reader(testChain, 'test').status(), /metadata/)
  const result = await reader(
    { ...testChain, system_properties: { tokenSymbol: 'TVARA', tokenDecimals: 12 } },
    'test',
  ).status()
  assert.equal(result.symbol, 'TVARA')
  await assert.rejects(reader(testChain, 'main').status(), /genesis/)
})
