import { test } from 'node:test'
import assert from 'node:assert/strict'
import { TypeRegistry } from '@polkadot/types'
import {
  actions,
  assertReleased,
  residentServices,
  serviceCall,
  type Services,
} from '../sdk/services.js'
import { foundationServices } from '../sdk/foundationServices.js'
import type { Registry } from '../sdk/registry.js'
import { tradeHeaders as trade } from '../sdk/genesisHeaders.js'
import { productionHeaders as production } from '../sdk/workshopHeaders.js'

const program = '0x' + '31'.repeat(32)
const shop = '0x' + '21'.repeat(32)
const api = new TypeRegistry()
const reg = { api, program, deployment: 23 } as unknown as Registry
function sample(): Services {
  return {
    actor: shop,
    resident: 1,
    version: 3n,
    block: 540,
    wood: 2,
    rules: 1,
    locked: false,
    charter: undefined,
    workshop: {
      shop,
      cycle: 10,
      limit: 32,
      held: 0,
      issued: 1,
      closed: false,
      writer: { phase: 'live', address: shop },
      latest: '7',
      balance: 1n,
      since: 491,
      revoked: 0,
      order: {
        serial: '7',
        epoch: 3n,
        start: 501,
        until: 552,
        state: 2,
        end: 502,
        period: 3,
        source: [1, 502, 2, 1],
        asset: 'original',
      },
    },
  }
}

test('only a checked active writer can collect a new period, once per receipt', () => {
  const s = sample()
  assert.deepEqual(actions(s), ['collect', 'reserve'])
  const call = serviceCall(reg, s, 'collect', 600)
  assert.equal(call.endpoint, shop)
  assert.equal(call.value, 0n)
  assert.equal(call.payload, production.Collect + '0700000000000000030000000000000003000000')
  const w = s.workshop!
  w.limit = 1
  assert.deepEqual(actions(s), ['reserve'])
  w.limit = 32
  w.order!.period = 2
  assert.ok(!actions(s).includes('collect'))
  w.order!.source = null
  assert.ok(actions(s).includes('make'))
  w.writer = { phase: 'registered' }
  assert.deepEqual(actions(s), [])
  w.writer = { phase: 'live', address: program }
  assert.deepEqual(actions(s), [])
})
test('predecessor, quota, expiry, controller, revocation and custody constrain material use', () => {
  const s = sample(),
    w = s.workshop!
  assert.throws(() => serviceCall(reg, s, 'reserve', 661), /QUOTE_CHANGED/)
  const tx = serviceCall(reg, s, 'reserve', 660)
  assert.equal(tx.endpoint, reg.program)
  assert.ok(tx.payload.startsWith(trade.Reserve))
  w.order!.state = 1
  assert.deepEqual(actions(s), ['release', 'make'])
  s.version = 4n
  assert.deepEqual(actions(s), ['release'])
  s.version = 3n
  s.block = 552
  assert.deepEqual(actions(s), ['release'])
  s.block = 540
  w.closed = true
  assert.deepEqual(actions(s), ['release'])
  s.locked = true
  assert.deepEqual(actions(s), [])
  w.closed = s.locked = false
  w.held = 1
  w.order!.state = 3
  assert.deepEqual(actions(s), [])
  w.held = 0
  w.latest = '8'
  assert.deepEqual(actions(s), [])
  s.workshop = undefined
  assert.deepEqual(actions(s), [])
})
test('bond belongs to the original wallet even without a resident', () => {
  const state = {
    actor: program,
    locked: false,
    block: 129,
    charter: { bondProgram: shop, bond: [10, 310], bondAmount: 10n ** 12n, bondBlocks: 300 },
  } as Services
  assert.deepEqual(actions(state), [])
  state.block = 310
  assert.deepEqual(actions(state), ['withdraw'])
  state.charter!.bond = null
  assert.deepEqual(actions(state), ['lock'])
  assert.equal(serviceCall(reg, state, 'lock', 400).value, 10n ** 12n)
})
test('an open order prevents handover, older deployments do not access the trade service', async () => {
  let state = 1
  const mock = {
    ...reg,
    ws: {
      async send(_: string, params: unknown[]) {
        assert.equal(params.at(-1), 'pinned')
        const method = (params[2] as string).slice(0, 34)
        const value =
          method === trade.LatestOrder
            ? api.createType('u64', 7)
            : api.createType('Option<(u64,u64,u64,u32,u32,u8,u32)>', [1, 1, 3, 500, 620, state, 0])
        return {
          code: { Success: 'Manual' },
          payload: method.slice(0, 30) + '0500' + Buffer.from(value.toU8a()).toString('hex'),
        }
      },
    },
  } as unknown as Registry
  await assertReleased({ ...reg, deployment: 8 }, 'pinned', 1)
  await assert.rejects(assertReleased(mock, 'pinned', 1), /ORDER_HELD/)
  state = 3
  await assertReleased(mock, 'pinned', 1)
  await assert.rejects(residentServices(reg, {} as never), /UNSUPPORTED_DEPLOYMENT/)
})

test('foundation stake checks pinned terms, maturity and current rules before signing', async () => {
  const bondAmount = 2_345_678_901_234n
  const peers = Array<string>(11).fill(shop)
  const rows: Record<string, unknown> = {
    'Governance.Mandate': [shop, [shop, shop], shop, shop, 1, 2, 30, shop, 60],
    'Governance.Latest': [1, shop],
    'Offices.Current': [shop, 1, null, 1],
    'Stake.Position': null,
    'Stake.Terms': [47, String(bondAmount)],
  }
  const frame = {
    at: 'pinned',
    peers,
    encode: () => '',
    read: async (_: number, method: string, _type: string, arg: string) =>
      method === 'Offices.Current' && arg === '02' ? null : (rows[method] ?? null),
  }
  const map = {
    at: frame.at,
    owner: shop,
    program,
    block: 56,
    transfers: {},
    protocol: { rules: { version: 2 } },
  }
  type Args = Parameters<typeof foundationServices>
  const client = {
    peers,
    registry: program,
    owner: shop,
    encode: frame.encode,
    timing: [4, 10, 9, 60, 47, bondAmount, 1, 2, 3, 4],
    target: () => ({ program: shop, payload: 'call' }),
  }
  const estimate = async (build: Parameters<Args[4]>[0]) => {
    const current = frame as unknown as ReturnType<Args[2]>
    const { value } = await build(current)
    return { value: String(value), submit: () => build(current) }
  }
  const sdk = foundationServices(
    client as unknown as Args[0],
    {} as Args[1],
    (() => frame) as unknown as Args[2],
    (async () => map) as unknown as Args[3],
    estimate as unknown as Args[4],
  )
  const read = () => sdk.services(map as unknown as Parameters<typeof sdk.services>[0])
  const state = await read()
  assert.equal(state.charter?.bondBlocks, 47)
  assert.equal(state.charter?.bondAmount, bondAmount)
  const offer = await sdk.quoteService(state, 'lock')
  assert.equal(offer.value, String(bondAmount))
  map.protocol.rules.version++
  await assert.rejects(offer.submit({} as never), /QUOTE_CHANGED/)
  rows['Stake.Terms'] = [47, '1']
  await assert.rejects(read(), /QUOTE_CHANGED/)
  rows['Stake.Terms'] = [47, String(bondAmount)]
  rows['Stake.Position'] = [10, 310]
  await assert.rejects(read(), /QUOTE_CHANGED/)
  rows['Stake.Position'] = [10, 57]
  assert.deepEqual(actions(await read()), [])
  map.block++
  assert.deepEqual(actions(await read()), ['withdraw'])
  assert.equal((await sdk.quoteService(await read(), 'withdraw')).value, '0')
})
