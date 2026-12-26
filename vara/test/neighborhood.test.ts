import test from 'node:test'
import assert from 'node:assert/strict'
import { TypeRegistry } from '@polkadot/types'
import { u8aToHex } from '@polkadot/util'
import { worldId } from '@myaiworld/protocol'
import { VARA_LOCAL, VARA_TESTNET } from '../sdk/config.js'
import { target } from '../sdk/direct.js'
import { messageHeaders as chat } from '../sdk/messageHeaders.js'
import {
  messageCode,
  cleanLine,
  region,
  neighborhood,
  neighborhoodCode,
} from '../sdk/neighborhood.js'
import { neighborhoodHeaders as h } from '../sdk/neighborhoodHeaders.js'
import type { Registry } from '../sdk/registry.js'

test('game builds bind a distinct genesis to loopback DEV and public WSS', () => {
  const dev = { environment: 'dev', rpc: 'ws://127.0.0.1:9944', social: true } as const
  assert.equal(target(dev).genesis, VARA_LOCAL)
  for (const rpc of ['ws://localhost:9944', 'ws://127.0.0.1:19945', 'ws://127.0.0.1:19946'])
    assert.throws(() => target({ ...dev, rpc }), /NETWORK_PIN/)
  const net = { ...dev, environment: 'test' } as const
  for (const rpc of [
    dev.rpc,
    'https://rpc.example',
    'wss://127.0.0.1',
    'wss://secret@rpc.example',
    'wss://rpc.example?token=a',
    'wss://rpc.example#main',
  ]) {
    assert.throws(() => target({ ...net, rpc }))
  }
  assert.equal(target({ ...net, rpc: 'wss://rpc.example/ws' }).genesis, VARA_TESTNET)
})
test('district boundaries use floor division and speech counts UTF-8 bytes', () => {
  assert.deepEqual(region(worldId(-65, -1)), [-2, -1])
  assert.deepEqual(region(worldId(-64, 64)), [-1, 1])
  for (const text of ['早'.repeat(60), '🌱'.repeat(45), '0x1234'])
    assert.equal(cleanLine(text), text)
  for (const text of ['\t', '　', 'A\u202e', 'A\nB', '\ud800', '早'.repeat(61)])
    assert.throws(() => cleanLine(text))
})

const world = '0x' + '11'.repeat(32)
const message = '0x' + '22'.repeat(32)
function reader(reply: (header: string) => [string, unknown], binding = world, code = messageCode) {
  const api = new TypeRegistry()
  Object.assign(api, {
    at: async () => ({
      query: {
        gearProgram: {
          programStorage: async (id: string) => {
            assert.equal(id, message)
            return { toJSON: () => ({ active: { codeId: code, state: { initialized: null } } }) }
          },
        },
      },
    }),
  })
  const reg = {
    api,
    program: world,
    ws: {
      async send(method: string, params: unknown[]) {
        assert.equal(method, 'gear_calculateReplyForHandle')
        const header = String(params[2]).slice(0, 34)
        const target = params[1]
        const conversation = Object.values(chat).some((h) => h === header)
        assert.equal(target, conversation ? message : world)
        const [type, value] = header === chat.Binding ? (['H256', binding] as const) : reply(header)
        return {
          code: { Success: 'Manual' },
          payload:
            header.slice(0, 30) +
            (conversation ? '0100' : '0a00') +
            u8aToHex(api.createType(type, value).toU8a()).slice(2),
        }
      },
    },
  } as unknown as Registry
  const denied = async () => {
    throw Error('unexpected')
  }
  return neighborhood(
    reg,
    [neighborhoodCode],
    undefined,
    new WeakMap(),
    denied,
    denied,
    denied,
    message,
  )
}
test('32-row district pages, invalidation, and duplicate serial rejection', async () => {
  let n = 0,
    version = 33
  const plot = worldId(0, 0)
  const client = reader((header) => {
    if (header === h.Activity) return ['u64', version]
    assert.equal(header, h.District)
    n++
    const first = n === 1 || n === 4
    return [
      '(u64,u64,Vec<(u64,u64,u64,u32,Text,u32,u8)>)',
      [
        version === 35 ? 35 : 33,
        33,
        Array.from({ length: first ? 32 : 1 }, (_, i) => [
          first || n === 5 ? i + 1 : 33,
          plot,
          0,
          1,
          'A',
          1,
          1,
        ]),
      ],
    ]
  })
  const s = { population: 33, block: 2, at: 'head', transfers: {} }
  assert.equal((await client.people(s, [plot])).length, 33)
  await client.people(s, [plot])
  assert.equal(n, 2)
  version++
  assert.equal((await client.people(s, [plot])).length, 33)
  assert.equal(n, 3)
  version++
  await assert.rejects(client.people(s, [plot]), /RESIDENT_POSITION/)
})
test('speech binds the plot, page cursor and controller epoch', async () => {
  const client = reader((header) => {
    assert.equal(header, chat.Messages)
    return [
      'Vec<(u64,u64,u64,u64,u64,u32,u64,Text)>',
      [[5, 17, 3, 2, 4, 57, 1700000000000, '早安 🌅']],
    ]
  })
  assert.deepEqual(await client.messages('at', 17), [
    {
      seq: 5,
      plot: 17,
      serial: 3,
      epoch: 2n,
      revision: 4,
      timestamp: 1700000000000,
      block: 57,
      text: '早安 🌅',
    },
  ])
  await assert.rejects(client.messages('at', 18), /MESSAGE/)
  await assert.rejects(client.messages('at', 17, 5), /MESSAGE/)
  await assert.rejects(
    client.quoteSpeech({ at: 'at', block: 57, population: 3, transfers: {} }, 17, 'x'),
    /DENIED/,
  )
})

test('wrong Message code or ledger binding fails before reading any line', async () => {
  const denied = (): never => {
    throw Error('UNEXPECTED')
  }
  await assert.rejects(reader(denied, message).messages('at', 1), /MESSAGE_WORLD/)
  await assert.rejects(reader(denied, world, neighborhoodCode).messages('at', 1), /MESSAGE_CODE/)
})
