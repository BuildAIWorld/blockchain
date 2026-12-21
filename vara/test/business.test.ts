import { test } from 'node:test'
import assert from 'node:assert/strict'
import { issuedAsset, issuedKey } from '../sdk/business.js'
import { worldKey } from '../sdk/protocol.js'
import type { Registry } from '../sdk/registry.js'
import { TypeRegistry } from '@polkadot/types'
import { u8aToHex } from '@polkadot/util'
import { catalogHeaders, tradeHeaders, genesisHeaders } from '../sdk/genesisHeaders.js'

const a = '0x' + '01'.repeat(32),
  b = '0x' + '02'.repeat(32)
const world = worldKey(a, b)
test('issued serials are scoped to world, category and issuer and retain u64 precision', () => {
  const last = (1n << 64n) - 1n
  const first = issuedKey(world, 10, 1n, last)
  assert.equal(first, world + '/10/1/18446744073709551615')
  assert.notEqual(first, issuedKey(world, 11, 1n, last))
  assert.notEqual(first, issuedKey(world, 10, 2n, last))
  assert.notEqual(first, issuedKey(worldKey(b, a), 10, 1n, last))
  for (const bad of [0n, -1n, last + 1n]) {
    assert.throws(() => issuedKey(world, 10, bad, 1n))
    assert.throws(() => issuedKey(world, 10, 1n, bad))
  }
  for (const kind of [9, 1, 10.5, 2 ** 32]) assert.throws(() => issuedKey(world, kind, 1n, 1n))
})
test('issued assets reject old deployments, foreign world pins and invalid serials before RPC', async () => {
  const reg = { deployment: 20, program: b, root: { origin: b } } as Registry
  await assert.rejects(issuedAsset({ ...reg, deployment: 19 }, 'at', 1n), /UNSUPPORTED_DEPLOYMENT/)
  await assert.rejects(issuedAsset({ ...reg, program: a }, 'at', 1n), /UNSUPPORTED_DEPLOYMENT/)
  await assert.rejects(issuedAsset(reg, 'at', 0n), /ISSUED_ID/)
})

test('a revoked issue still resolves the original edition and latest controller at one block', async () => {
  const codec = new TypeRegistry()
  const state = [1, 7, 1, 10, 40, 2, 15]
  const grant = [[a, [10, 1, 1], [2, 0], 1], 0, 1, 9, 16]
  const replies: Record<string, [number, string, unknown]> = {
    [tradeHeaders.TradeOrder]: [5, 'Option<(u64,u64,u64,u32,u32,u8,u32)>', state],
    [tradeHeaders.Issuer]: [5, 'Option<((H256,(u32,u32,u32),[u64;2],u64),u64,u64,u32,u32)>', grant],
    [genesisHeaders.Controller]: [1, 'Option<(H256,u64)>', [a, 2]],
    [catalogHeaders.EditionOf]: [2, 'Option<(H256,H256,u32,u32)>', [b, a, 1, 4]],
  }
  const reg = {
    deployment: 20,
    root: { origin: b },
    program: b,
    api: { genesisHash: { toHex: () => a }, createType: codec.createType.bind(codec) },
    ws: {
      async send(method: string, args: string[]) {
        assert.equal(method, 'gear_calculateReplyForHandle')
        assert.equal(args[1], b)
        assert.equal(args[5], 'block')
        const header = args[2]!.slice(0, 34)
        const [route, type, value] = replies[header]!
        return {
          code: { Success: 'Manual' },
          payload:
            header.slice(0, 30) +
            '0' +
            route +
            '00' +
            u8aToHex(codec.createType(type, value).toU8a()).slice(2),
        }
      },
    },
  } as unknown as Registry
  const read = () => issuedAsset(reg, 'block', 12n)
  assert.deepEqual(await read(), {
    id: world + '/10/1/12',
    program: a,
    category: 10,
    number: 1,
    revision: 1,
    digest: b,
    issuedAt: 15,
    resident: 7n,
    controller: a,
    version: 2n,
  })
  grant[4] = 14
  await assert.rejects(read(), /INCONSISTENT_ISSUE/)
  grant[4] = 15
  assert.ok(await read())
  state[6] = 40
  await assert.rejects(read(), /INCONSISTENT_ISSUE/)
  for (const outcome of [1, 3]) {
    state[5] = outcome
    assert.equal(await read(), null)
  }
})
