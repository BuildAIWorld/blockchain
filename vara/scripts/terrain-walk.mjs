// Reproducible exploration order, never a fixed map. Public DEV identities only.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { setTimeout as wait } from 'node:timers/promises'
import { encodeRoute, worldId, worldPoint } from '@myaiworld/protocol'
import { u8aToHex } from '@polkadot/util'
import { onDev, submit } from './chain.mjs'
import { historicalSoloPath as soloPath, reader } from './contract-release.mjs'
import reviewed from './foundation-contracts-v32.json' with { type: 'json' }
import previous from './game-dev-v31-solo.json' with { type: 'json' }

const statusType = '(u32,u32,u32,u64,u128,Vec<u64>,Option<(u32,Vec<u64>,u128)>)'
const fee = 1e10
const unit = 1e12
const id = (pair) => u8aToHex(pair.publicKey)
const directions = [
  [1, 0],
  [0, 1],
  [-1, 0],
  [0, -1],
  [1, 1],
]

async function walk(ctx) {
  const { api, ws, alice, keyring } = ctx
  const { pin, peers, verified } = JSON.parse(readFileSync(soloPath))
  assert(verified && pin.abi === 32 && pin.control && pin.root.origin === process.argv[3])
  assert.equal((await api.rpc.chain.getBlockHash(1)).toHex(), previous.block)
  assert.deepEqual(
    pin.codes,
    reviewed.map((p) => p.codeId),
  )
  for (const role of [3, 4])
    assert.equal(
      (await api.query.gearProgram.programStorage(peers[role])).toJSON()?.active?.codeId,
      pin.codes[role],
    )
  const { encode, read } = reader(ctx, peers)
  const status = () => read(4, 'Rounds.Status', statusType, encode('u64', 0))
  const center = (await read(4, 'GeographyView.Territory', '(u32,u64,u32,u64,u64,Vec<u64>)'))[5][0]
  const { x, z } = worldPoint(center)
  const cell = (dx, dz) => worldId(x + dx, z + dz)
  const team = directions.map(([dx, dz], i) => ({
    dx,
    dz,
    start: cell(dx, dz),
    pair: keyring.addFromUri('//WorldDev//Terrain32//' + i),
  }))
  console.log('DEV world, centre', pin.root.origin, x, z)
  const send = async (a, role, name, type, values, value) => {
    const body = reviewed[role].headers[name] + encode(type, values)
    const sim = await ws.send('gear_calculateGasForHandle', [
      id(a.pair),
      peers[role],
      body,
      value,
      true,
    ])
    const gas = Math.ceil(sim.min_limit * 1.4)
    assert(gas > 0 && gas <= api.consts.gearGas.blockGasLimit.toNumber())
    await submit(api.tx.gear.sendMessage(peers[role], body, gas, value, true), a.pair, (block) =>
      console.log('Finalized', name, id(a.pair), block),
    )
  }
  const transfers = []
  for (const { pair } of team) {
    if ((await api.query.system.account(pair.publicKey)).data.free.toBigInt() === 0n)
      transfers.push(api.tx.balances.transferKeepAlive(pair.publicKey, 2000 * unit))
  }
  if (transfers.length) await submit(api.tx.utility.batchAll(transfers), alice)
  const token = (a) => read(3, 'Residents.TokenOf', 'u64', id(a.pair).slice(2))
  const [start] = await status()
  await Promise.all(
    team.map(async (a, i) => {
      if (!(await token(a)))
        await send(
          a,
          3,
          'Birth.Apply',
          '(u128,u64,Text,u32,u8,u32,u32,(u32,u32),Option<(u32,H256)>)',
          [
            1,
            a.start,
            ['东岬', '南川', '西岭', '北原', '溪谷'][i],
            24,
            0,
            1,
            start + 100,
            [0, 1],
            null,
          ],
          unit,
        )
    }),
  )
  for (const a of team) {
    a.token = await token(a)
    assert(a.token > 0)
    const [who, epoch] = await read(
      3,
      'Residents.Controller',
      'Option<(H256,u64)>',
      encode('u64', a.token),
    )
    assert.equal(who, id(a.pair))
    a.epoch = epoch
  }
  assert.equal(new Set(team.map((a) => a.token)).size, 5)
  console.log(
    'Resident serials',
    team.map((a) => a.token),
  )
  async function order(a, end, targets, h, round) {
    const [from, revision] = await read(
      4,
      'WorldMobility.Position',
      'Option<(u64,u64,u32,Option<(H256,u128)>)>',
      encode('u64', a.token),
    )
    const path = [from]
    let { x: u, z: v } = worldPoint(from)
    const dest = worldPoint(end)
    while (u !== dest.x) {
      u += Math.sign(dest.x - u)
      path.push(worldId(u, v))
    }
    while (v !== dest.z) {
      v += Math.sign(dest.z - v)
      path.push(worldId(u, v))
    }
    const values = [round + 1, a.token, [from, revision]]
    const types = ['u128', 'u64', '(u64,u64)']
    let value = fee * targets.length
    if (path.length > 1) {
      const { steps, packed } = encodeRoute(path)
      const route = [steps, [...packed]]
      const [last, fare] = await read(
        4,
        'WorldMobility.QuoteRoute',
        'Option<(u64,u128)>',
        encode('(u64,(u16,Vec<u8>))', [from, route]),
      )
      assert.equal(last, end)
      value += Number(fare)
      values.push(route)
      types.push('(u16,Vec<u8>)')
    }
    if (targets.length) {
      values.push([round, targets])
      types.push('(u32,Vec<u64>)')
    }
    assert(Number.isSafeInteger(value))
    values.push([a.epoch, 1, 1, 1, h + 100], [0, 1])
    types.push('(u64,u32,u16,u8,u32)', '(u32,u32)')
    const method = !targets.length
      ? 'WorldMobility.Move'
      : path.length === 1
        ? 'WorldExploration.Register'
        : 'WorldExploration.MoveAndRegister'
    await send(a, 4, method, '(' + types.join(',') + ')', values, value)
    return value
  }
  const scout = team[4]
  const first = cell(2, 1)
  // Radius 2 and 3 are one connected batch. Four rotated strips share no cells.
  for (const radius of [0, 3, 4, 5, 6, 7, 8]) {
    const [h, round, deadline, count] = await status()
    const expected = radius === 0 ? 109 : 99 + (2 * radius + 1) ** 2
    if (count >= expected) continue
    assert.equal(deadline, 0)
    assert.equal(count, radius === 0 ? 108 : radius === 3 ? 109 : 99 + (2 * radius - 1) ** 2)
    const plans =
      radius === 0
        ? [[scout, scout.start, [first]]]
        : team.slice(0, 4).map((a) => {
            const cells = []
            for (const r of radius === 3 ? [2, 3] : [radius]) {
              for (let i = 1 - r; i <= r; i++) {
                const k = cell(r * a.dx - i * a.dz, r * a.dz + i * a.dx)
                if (k !== first) cells.push(k)
              }
            }
            const step = radius === 3 ? 1 : radius - 1
            return [a, cell(step * a.dx, step * a.dz), cells]
          })
    console.log(
      'Plan',
      round,
      radius,
      plans.map((p) => p[2].length),
    )
    const jobs = plans.map((args) => order(...args, h, round))
    if (radius === 4) jobs.push(wait(5500).then(() => order(scout, center, [], h, round)))
    const quotes = await Promise.all(jobs)
    for (let i = 0; i < 80; i++) {
      const [, next, , plots] = await status()
      if (next === round + 1) {
        assert.equal(plots, expected)
        break
      }
      assert(next === round && i < 79)
      await wait(1200)
    }
    for (const [i, [a, , targets]] of plans.entries()) {
      const row = await read(
        4,
        'Settlement.Receipt',
        'Option<(u8,u8,u32,Vec<u64>,u128,u128,u32)>',
        encode('(H256,u128)', [id(a.pair), round + 1]),
      )
      assert.equal(row[1], 2)
      assert.deepEqual(new Set(row[3]), new Set(targets))
      assert.deepEqual(row.slice(4, 6), [quotes[i], 0])
    }
    console.log('Confirmed', round, radius, expected)
  }
}
assert.equal(process.argv[2], '--solo')
assert.match(process.argv[3], /^0x[0-9a-f]{64}$/)
await onDev(walk)
