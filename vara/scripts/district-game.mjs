// Signed pagination and travel smoke checks on disposable ten-program worlds.
import assert from 'node:assert/strict'
import { u8aToHex } from '@polkadot/util'
import { region } from '../dist/neighborhood.js'
import { query, unit } from '../dist/registry.js'
import { submit } from './chain.mjs'
import { commuteCenter } from './commute.mjs'
import { checkMetadata } from './foundation-abi.mjs'
import { buildPrograms } from './foundation-build.mjs'
import { deploy } from './foundation-deploy.mjs'
import { record } from './measure.mjs'
import { withProjectNode } from './project-node.mjs'
import { charge } from './trace.mjs'

const ordinary = buildPrograms()
checkMetadata(ordinary)
const indexed = buildPrograms(undefined, { district: true }).get(4)
assert(indexed.districtProbe)
assert.notEqual(indexed.codeId, ordinary.get(4).codeId)
assert.deepEqual(Object.entries(indexed.headers), Object.entries(ordinary.get(4).headers))

async function run(ctx, world) {
  const { api, ws, alice, operator, solara, keyring } = ctx
  const id = (pair) => u8aToHex(pair.publicKey)
  const { read, call, encode, address, costs, owner, at } = await deploy(
    ctx,
    new Map(ordinary).set(4, world),
    {
      charter: [id(alice), [id(operator), id(solara)]],
    },
  )
  const profile = world.districtProbe ? 'indexed' : 'standard'
  const program = address(4)
  const gasPrice = api.consts.gearBank.gasMultiplier.toJSON().valuePerGas
  const centers = (
    await read(4, 'GeographyView.Territory', '(u32,u64,u32,u64,u64,Vec<u64>)', '', 5)
  )[5]
  const c = await commuteCenter(
    centers.filter((x) => String(region(x)) === String(region(x + 1))),
    (plot, path) =>
      read(
        4,
        'WorldMobility.QuoteRoute',
        'Option<(u64,u128)>',
        encode('(u64,(u16,Vec<u8>))', [plot, path]),
        8,
      ),
  )
  const zone = region(c)
  const expiry = async () => Number((await api.query.gear.blockNumber()).toString()) + 90
  const birth = (name, until) =>
    call(
      3,
      'Birth.Apply',
      encode('(u128,u64,Text,u32,u8,u32,u32,(u32,u32),Option<(u32,H256)>)', [
        1,
        c + 1,
        name,
        24,
        0,
        1,
        until,
        [0, 1],
        null,
      ]),
      unit,
      120000000000,
    )
  await submit(birth('Visitor', await expiry()), alice)
  const guests = Array.from({ length: 32 }, (_, i) => keyring.addFromUri('//Alice//Guest' + i))
  const view = (hash, key, args, type, route = 7) =>
    query({ api, ws, program, owner }, world.headers[key] + args, hash, type, 0, route)
  const verify = async (hash, revision, expectedAt) => {
    const version = 33 + revision
    const page = (after) =>
      view(
        hash,
        'Neighborhood.District',
        encode('(i32,i32,u64)', [...zone, after]),
        '(u64,u64,Vec<(u64,u64,u64,u32,Text,u32,u8)>)',
      )
    assert.equal(await view(hash, 'Neighborhood.Activity', '', 'u64'), version)
    const [first, last, end] = await Promise.all([0, 32, 33].map(page))
    assert.deepEqual(end, [version, 33, []])
    assert.deepEqual(first.slice(0, 2), end.slice(0, 2))
    assert.deepEqual(last.slice(0, 2), end.slice(0, 2))
    assert.equal(first[2].length, 32)
    assert.equal(last[2].length, 1)
    const rows = [...first[2], ...last[2]]
    const plot = c + 1 - (revision % 2)
    const pos = await view(
      hash,
      'WorldMobility.Position',
      encode('u64', 1),
      'Option<(u64,u64,u32,Option<(H256,u128)>)>',
      8,
    )
    assert.deepEqual(pos, [
      plot,
      revision,
      expectedAt ?? pos[2],
      revision ? [owner, 1 + revision] : null,
    ])
    assert.deepEqual(rows[0], [1, plot, revision, pos[2], 'Visitor', 24, 0])
    for (const [i, row] of rows.entries()) {
      assert.equal(row[0], i + 1)
      assert(row[3] > 0)
      if (i) assert.deepEqual(row, [i + 1, c + 1, 0, row[3], row[4], 24, 0])
    }
    assert.deepEqual(
      rows
        .slice(1)
        .map((r) => r[4])
        .sort(),
      guests.map((_, i) => 'Guest' + i).sort(),
    )
    record({ kind: 'district', profile, program, hash, zone, version, rows })
    return rows.slice(1)
  }
  // Fund in one batch. Each guest signs separately. Shared blocks are setup only.
  await submit(
    api.tx.utility.batchAll(
      guests.map((pair) => api.tx.balances.transferKeepAlive(pair.publicKey, 100n * unit)),
    ),
    alice,
  )
  for (let i = 0; i < guests.length; i += 4) {
    const until = await expiry()
    await Promise.all(
      guests.slice(i, i + 4).map((pair, j) => submit(birth('Guest' + (i + j), until), pair)),
    )
    record({ kind: 'guests', profile, count: i + 4 })
  }
  const others = await verify(await at(), 0)
  for (let revision = 0; revision < 4; revision++) {
    const direction = revision % 2
    const nonce = revision + 2
    const params = encode('(u128,u64,(u64,u64),(u16,Vec<u8>),(u64,u32,u16,u8,u32),(u32,u32))', [
      nonce,
      1,
      [c + 1 - direction, revision],
      [1, [direction]],
      [1, 1, 1, 1, await expiry()],
      [0, 1],
    ])
    const value = 100000000n
    await costs.execute(
      call(4, 'WorldMobility.Move', params, value, 55000000000),
      alice,
      'move',
      { value, params },
      {
        async verify(row) {
          const cost = charge(row, gasPrice)
          assert.equal(cost.residual, '0')
          assert.equal(cost.messages, 6)
          const receipt = await view(
            row.hash,
            'Settlement.Receipt',
            encode('(H256,u128)', [owner, nonce]),
            'Option<(u8,u8,u32,Vec<u64>,u128,u128,u32)>',
            11,
          )
          assert.deepEqual(receipt, [23, 2, 0, [], Number(value), 0, 1])
          assert.deepEqual(await verify(row.hash, revision + 1, cost.gearBlock), others)
          record({ kind: 'district-move', profile, hash: row.hash, nonce, cost, receipt })
        },
      },
    )
  }
}

for (const world of [ordinary.get(4), indexed]) await withProjectNode((ctx) => run(ctx, world))
