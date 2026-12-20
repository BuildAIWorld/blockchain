import { pageV9 } from '../dist/protocol.js'
import assert from 'node:assert/strict'
import { genesisHeaders as v5 } from '../dist/legacyGenesisHeaders.js'
import { query } from '../dist/registry.js'
import { u8aToHex } from '@polkadot/util'

// Frozen Sails selectors. Old programs retain their own interface IDs.
const v3 = {
  Census: '0x474d01105421f2a48f31c01203000000',
  Config: '0x474d01105421f2a48f31c01204000000',
  Status: '0x474d01105421f2a48f31c01210000000',
  Inventory: '0x474d01105421f2a48f31c01209000000',
  Territory: '0x474d01105421f2a48f31c01212000000',
  Page: '0x474d01105421f2a48f31c0120a000000',
  Account: '0x474d01105421f2a48f31c01200000000',
  Resident: '0x474d01105421f2a48f31c0120e000000',
}
const v4 = {
  Census: '0x474d01103ccc471e760d173704000000',
  Config: '0x474d01103ccc471e760d173705000000',
  Status: '0x474d01103ccc471e760d173714000000',
  Inventory: '0x474d01103ccc471e760d17370c000000',
  Territory: '0x474d01103ccc471e760d173716000000',
  Page: '0x474d01103ccc471e760d17370e000000',
  Account: '0x474d01103ccc471e760d173700000000',
  Resident: '0x474d01103ccc471e760d173712000000',
  Handovers: '0x474d01103ccc471e760d17370a000000',
  TokenMetadata: '0x474d01103ccc471e760d173717000000',
}
const person = '(u64,u64,u32,u64,H256,Text,u32,u8)'
const tileType = 'Vec<(u64,H256,H256,bool,i8,u32,u32,u32,u32,bool,[u32;2],u8)>'
const zero = '0x' + '00'.repeat(32)
export async function snapshot(reg, at, expectedDev, version) {
  const legacy = { 3: v3, 4: v4, 5: v5 }[version]
  assert(legacy)
  const { api, owner, program } = reg
  const read = (payload, type) => query(reg, payload, at, type)
  const [birth, count, , schema] = await read(legacy.Census, '(H256,u64,u64,u16)')
  assert.equal(schema, version)
  assert(count <= 64)
  const config = await read(legacy.Config, '(u32,u64,Vec<u64>,u128,u128,u32,u32,u8,H256)')
  assert.equal(config[8], expectedDev)
  const [, round, deadline, revealed, burn, sales] = await read(
    legacy.Status + owner.slice(2),
    '(u32,u32,u32,u64,u128,u64,Vec<u64>,Option<(u32,Vec<u64>,u128)>)',
  )
  const [harvests] = await read(legacy.Inventory + owner.slice(2), '(u64,u64,u64)')
  const [, , seed, prepared] = await read(legacy.Territory, '(u32,u64,u32,u64)')
  assert.deepEqual(
    [round, deadline, revealed, BigInt(burn), sales, harvests, prepared],
    [1, 0, 108, 0n, 0, 0, 0],
    'Only untouched DEV terrain can be imported',
  )
  const rows = await read(legacy.Page + '0000000000000000', tileType)
  assert.equal(rows.length, 108)
  const tiles = rows.map(([id, found, title, sale, height, wood, ore]) => {
    assert(found === zero && title === zero && sale)
    return [id, height, wood, ore]
  })
  const records = []
  let origin = [program, birth]
  for (let i = 1; i <= count; i++) {
    const who = await read(
      legacy.Account + u8aToHex(api.createType('u64', i).toU8a()).slice(2),
      'Option<H256>',
    )
    const record = await read(legacy.Resident + who.slice(2), 'Option<' + person + '>')
    assert.equal(record[0], i)
    if (schema >= 4) {
      const [revision, minted, outgoing] = await read(
        legacy.Handovers + who.slice(2),
        '(u64,bool,Option<(u64,H256,H256,u64,u32)>,Vec<(u64,H256,H256,u64,u32)>,u32)',
      )
      assert.deepEqual(
        [revision, minted, outgoing],
        [0, true, null],
        'Cannot import transferred or locked residents',
      )
      const id = u8aToHex(api.createType('u64', i).toU8a()).slice(2)
      const [signer, world, issuer, original] = await read(
        legacy.TokenMetadata + id,
        'Option<(H256,H256,H256,' + person + ')>',
      )
      assert.equal(signer, who)
      assert.deepEqual(original, record)
      if (i === 1) origin = [world, issuer]
      assert.deepEqual(
        origin,
        [world, issuer],
        'Multiple birth issuers require a separate importer',
      )
    }
    records.push([who, record])
  }
  const bytes = api
    .createType('(H256,H256,u32,Vec<u64>,Vec<(u64,i8,u32,u32)>,Vec<(H256,' + person + ')>)', [
      ...origin,
      seed,
      config[2],
      tiles,
      records,
    ])
    .toU8a()
  return {
    bytes,
    async verify(dest, h, head, project) {
      const check = (payload, type) => query(dest, payload, head, type)
      assert.deepEqual(
        await check(h.Page + '0000000000000000', pageV9),
        rows.map(([id, d, o, ...rest]) => [id, [d, 0], [o, 0], ...rest]),
      )
      assert.deepEqual(await check(h.Config, '(u32,u64,Vec<u64>,u128,u128,u32,u32,u8,H256)'), [
        ...config.slice(0, 8),
        project,
      ])
      assert.equal((await check(h.Census, '(H256,u64,u64,u16)'))[1], count)
      for (const [who, record] of records) {
        const id = u8aToHex(api.createType('u64', record[0]).toU8a()).slice(2)
        assert.deepEqual(
          await check(h.TokenMetadata + id, 'Option<(H256,H256,H256,' + person + ')>'),
          [who, ...origin, record],
        )
        assert.equal(await check(h.OwnerOf + id, 'H256'), who)
        assert.deepEqual(await check(h.Controller + id, 'Option<(H256,u64)>'), [who, 1])
      }
      console.log(
        'Verified DEV import',
        count,
        'residents and',
        rows.length,
        'plots. Original world:',
        program,
      )
    },
  }
}
