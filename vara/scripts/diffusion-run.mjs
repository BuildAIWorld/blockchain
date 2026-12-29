// EXP-0008 and EXP-0009. Never bind the public address book or operate a solo deployment.
import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
import { encodeRoute, plotLocation, worldId, worldNeighbors, worldPoint } from '@myaiworld/protocol'
import { u8aToHex } from '@polkadot/util'
import { onDev, submit } from './chain.mjs'
import { verifier37, payload } from './beacon.mjs'
import { signature } from './relay.mjs'
import { inspectActivity } from './activity-deploy.mjs'
import { capture, types } from './activity-evidence.mjs'
import { openDiffusion } from '../dist/diffusionDev.js'
import { cellsType, territoryAt } from '../dist/foundationTiles.js'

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
const originalSchedule = [0, 3, 4, 5, 6, 7, 8]
const originalCount = [108, 109, 148, 180, 220, 268, 324, 388]

async function run(ctx) {
  const { api, ws, alice, keyring } = ctx
  const [operation, root, label] = process.argv.slice(2)
  const latest = operation?.endsWith('-38')
  const mode = latest ? operation.slice(0, -3) : operation
  const schedule = latest ? [...originalSchedule, 9, 10, 10] : originalSchedule
  const count = latest ? [...originalCount, 389, 389, 390] : originalCount
  assert(process.argv.length === 5 && ['--inspect', '--walk'].includes(mode))
  const checked = await inspectActivity(ctx, latest ? 38 : 37)
  const { peers, pin } = checked.journal
  assert.equal(root, pin.root.origin)
  const ev = capture(ctx, checked, label)
  const { emit, encode, status, height, at } = ev
  const client = await openDiffusion({ api, ws: ev.transport, owner: id(alice) }, checked.journal)
  const read = async (role, name, type, args = '', hash) => {
    const s = await client.snapshot(hash)
    const value = await s.read(role, name, type, args)
    emit('view', { hash: s.at, role, name, type, args, value })
    return value
  }
  const account = latest ? '//WorldDev//Parallel38//' + root + '//' : '//WorldDev//Terrain37//'
  const team = directions.map(([dx, dz], i) => ({
    dx,
    dz,
    pair: keyring.addFromUri(account + i),
  }))
  const courier = keyring.addFromUri(account + 'Courier')
  const guests = latest
    ? [2, 4, 6, 8].map((round) => ({
        round,
        pair: keyring.addFromUri(account + 'Birth' + round),
      }))
    : []
  const limit = api.consts.gearGas.blockGasLimit.toNumber()
  let t = 0
  const watch = await api.rpc.chain.subscribeFinalizedHeads((h) => {
    emit('finality', { n: h.number.toNumber(), hash: h.hash.toHex(), observedMs: Date.now() })
  })
  const tx = async (pair, call, name, info = {}) => {
    assert.equal(mode, '--walk')
    ev.check()
    const owner = id(pair)
    let hash
    emit('intent', { t, name, owner, before: await at(), observedMs: Date.now(), ...info })
    const events = await submit(
      call,
      pair,
      (h) => {
        hash = h
      },
      (h) => emit('included', { t, name, owner, hash: h }),
    )
    const ids = events.filter((e) => e.method === 'MessageQueued').map((e) => e.data[0].toHex())
    const paid = events.find((e) => e.method === 'TransactionFeePaid')?.data[1].toString()
    const h = await height(hash)
    emit('final', { t, name, owner, hash, h, paid, ids, tx: call.hash.toHex(), ...info })
    console.log('Final', t, h, name, paid)
    if (name !== 'fund') assert(ids.length)
    return hash
  }
  async function message(pair, program, body, name, value, info) {
    const sim = await ws.send('gear_calculateGasForHandle', [id(pair), program, body, value, true])
    assert(sim.min_limit > 0 && sim.min_limit <= limit)
    const gas = Math.min(limit, Math.ceil(sim.min_limit * 1.25))
    return tx(pair, api.tx.gear.sendMessage(program, body, gas, value, true), name, {
      ...info,
      program,
      body,
      gas,
      value,
      sim,
    })
  }
  async function send(a, role, name, type, values, value) {
    const target = client.target(role, name, encode(type, values))
    return message(a.pair, target.program, target.payload, name, value, { role, values })
  }
  async function snapshot(label, hash) {
    const s = await client.snapshot(hash)
    const territory = await territoryAt(s)
    const origin = await s.read(4, 'WorldAtlas.Origin', '(u16,u16,u32,H256,u32)')
    assert.deepEqual(origin.slice(0, 2), [6, 4])
    const pool = await s.read(4, 'GeographyView.Unallocated', '[u64;2]')
    const plots = [],
      chunks = new Map(),
      tiles = [],
      stock = []
    for (let start = 0; ; ) {
      const page = await s.read(
        4,
        'GeographyView.Page',
        latest ? 'Vec<(u64,u64,i8,u32,u32,[u32;2],u8)>' : types.plot,
        encode('u64', start),
      )
      plots.push(...page)
      if (page.length < 256) break
      start = page.at(-1)[0] + 1
    }
    assert.equal(plots.length, territory.count)
    for (const [k] of plots) {
      const { x, z } = worldPoint(k)
      const { chunk, offset } = plotLocation(x, z)
      const key = chunk.x + ',' + chunk.z
      if (!chunks.has(key)) chunks.set(key, { ...chunk, offsets: [] })
      chunks.get(key).offsets.push(offset)
    }
    for (const { x, z, offsets } of chunks.values()) {
      for (let i = 0; i < offsets.length; i += 64) {
        const ids = offsets.slice(i, i + 64)
        const rows = await s.read(
          4,
          'WorldTiles.Cells',
          cellsType,
          encode('(i32,i32,Vec<u16>)', [x, z, ids]),
        )
        assert.equal(rows.length, ids.length)
        tiles.push(...rows)
      }
    }
    tiles.sort((a, b) => a[0][0] - b[0][0])
    assert.deepEqual(
      tiles.map((row) => row[0]),
      plots,
    )
    for (let i = 0; i < plots.length; i += 128) {
      stock.push(
        ...(await s.read(
          5,
          'Estate.Page',
          types.stock,
          encode(
            'Vec<u64>',
            plots.slice(i, i + 128).map((p) => p[0]),
          ),
        )),
      )
    }
    emit('snapshot', { label, hash, h: await height(hash), territory, origin, pool, tiles, stock })
    console.log(label, hash, territory.count)
    return { territory, plots }
  }
  async function relay() {
    let last
    for (let i = 0; i < 220; i++) {
      await wait(350)
      const head = (await api.rpc.chain.getBlockHash()).toHex()
      if (last === head) continue
      last = head
      const [h, round, end] = await status(head)
      if (!end) continue
      assert(round === t && (h < end + 8 || (latest && t === 9)))
      if (latest && t === 9) {
        if (h >= end + 8)
          return send({ pair: courier }, 4, 'Rounds.Expire', '(u128,u32)', [1000 + t, t], 0)
        continue
      }
      if (h < end + 2) continue
      const [ms, pulse, prior] = await ev.read(
        4,
        'Rounds.Witness',
        types.witness,
        encode('u32', t),
        head,
      )
      assert.equal(pulse, Math.ceil((ms - 1692803367000) / 3000) + 3)
      assert(!prior)
      let sig
      try {
        sig = await signature(pulse)
      } catch (e) {
        emit('retry', { t, pulse, error: String(e) })
        last = null
        continue
      }
      return message(
        courier,
        verifier37.address,
        payload(api, peers[4], t, pulse, sig),
        'proof',
        0,
        { ms, pulse, sig, observedMs: Date.now(), end },
      )
    }
    throw Error('no live round')
  }
  async function evidence(hash) {
    const q = (key, type, args = encode('u32', t)) => read(4, key, type, args, hash)
    const closed = await q('WorldAtlas.ClosedRound', types.closed)
    const witness = await q('Rounds.Witness', types.witness)
    const inputs = await q('Rounds.Inputs', types.inputs)
    const summary = await q('WorldActivity.Summary', types.summary)
    const moves = [],
      extra = []
    for (let i = 0; i < inputs[0]; i += 32)
      moves.push(...(await q('Rounds.Activity', types.movement, encode('(u32,u32)', [t, i]))))
    for (let i = 0; i < summary[4]; i += 32)
      extra.push(...(await q('WorldActivity.Entries', types.entries, encode('(u32,u32)', [t, i]))))
    emit('round', { t, hash, closed, witness, inputs, summary, moves, extra })
    if (latest && t === 9) assert(!closed[4] && !witness[2] && !summary[8])
    else assert(closed[4] && witness[2] && summary[8])
  }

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
  await ev.start()
  try {
    const anchor = await at()
    const [h0, next, end0, size] = await status(anchor)
    let { territory, plots } = await snapshot('baseline', anchor)
    const center = territory.centers[0]
    const { x, z } = worldPoint(center)
    const cell = (dx, dz) => worldId(x + dx, z + dz)
    console.log('World', root, x, z, 'next', next, 'deadline', end0)
    if (mode === '--inspect') return
    assert.equal(end0, 0)
    assert(next >= 1 && next <= schedule.length && size === count[next - 1])
    team.forEach((a) => {
      a.start = cell(a.dx, a.dz)
    })
    const transfers = []
    for (const pair of [...[...team, ...guests].map((a) => a.pair), courier]) {
      const free = (await api.query.system.account(pair.publicKey)).data.free.toBigInt()
      if (free === 0n)
        transfers.push(api.tx.balances.transferKeepAlive(pair.publicKey, 2000 * unit))
    }
    if (transfers.length) await tx(alice, api.tx.utility.batchAll(transfers), 'fund')
    const token = (a) => read(3, 'Residents.TokenOf', 'u64', id(a.pair).slice(2))
    for (const group of [
      [0, 1, 2],
      [3, 4],
    ]) {
      await Promise.all(
        group.map(async (i) => {
          const a = team[i]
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
                h0 + 100,
                [0, 1],
                null,
              ],
              unit,
            )
        }),
      )
    }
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
    emit('players', { members: team.map((a) => [a.token, id(a.pair), a.start]) })
    const scout = team[4],
      first = cell(2, 1)
    for (t = next; t <= schedule.length; t++) {
      const radius = schedule[t - 1]
      const [h, round, end, n] = await status()
      assert.deepEqual([round, end, n], [t, 0, count[t - 1]])
      const plans =
        radius > 8
          ? [[team[0], cell(radius - 1, 0), [cell(radius, 0)]]]
          : radius === 0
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
      const known = new Set(plots.map((p) => p[0]))
      const requested = new Set()
      for (const [, start, ids] of plans) {
        assert(known.has(start) && ids.length <= 20)
        const linked = new Set([start])
        for (const k of linked)
          for (const j of worldNeighbors(k)) if (ids.includes(j)) linked.add(j)
        assert.equal(linked.size, ids.length + 1)
        for (const k of ids) {
          assert(!known.has(k) && !requested.has(k))
          requested.add(k)
        }
      }
      assert(requested.size <= 64 && n + (t === 9 ? 0 : requested.size) === count[t])
      emit('plans', { t, radius, orders: plans.map(([a, k, ids]) => [a.token, k, ids]) })
      console.log('Register', t, requested.size)
      const jobs = plans.map((args) => order(...args, h, round))
      if (radius === 4) jobs.push(wait(5500).then(() => order(scout, center, [], h, round)))
      const guest = guests.find((g) => g.round === t)
      if (guest)
        jobs.push(
          (async () => {
            for (let j = 0; j < 80; j++) {
              const head = (await api.rpc.chain.getBlockHash()).toHex()
              const [now, current, end] = await status(head)
              if (current !== t || (end && now >= end - 1)) throw Error('missed registration')
              if (end && now >= end - 7)
                return send(
                  guest,
                  3,
                  'Birth.Apply',
                  '(u128,u64,Text,u32,u8,u32,u32,(u32,u32),Option<(u32,H256)>)',
                  [
                    1,
                    territory.centers[t / 2],
                    ['', '松岚', '青野', '临海', '秋池'][t / 2],
                    24,
                    0,
                    1,
                    h + 100,
                    [0, 1],
                    null,
                  ],
                  unit,
                )
              await wait(400)
            }
            throw Error('round did not open')
          })(),
        )
      const result = await Promise.allSettled([...jobs, relay()])
      for (const item of result) if (item.status === 'rejected') throw item.reason
      let hash = await at()
      for (let i = 0; i < 50 && (await status(hash))[1] === t; i++) {
        await wait(500)
        hash = await at()
      }
      const [, after, deadline, revealed] = await status(hash)
      assert.deepEqual([after, deadline, revealed], [t + 1, 0, count[t]])
      await evidence(hash)
      for (const [i, [a, , targets]] of plans.entries()) {
        const row = await read(
          4,
          'Settlement.Receipt',
          types.receipt,
          encode('(H256,u128)', [id(a.pair), t + 1]),
          hash,
        )
        if (latest && t === 9) {
          assert.equal(row[1], 3)
          assert.deepEqual(row[3], [])
          assert.equal(row[5], fee * targets.length)
          continue
        }
        assert.equal(row[1], 2)
        assert.deepEqual(new Set(row[3]), new Set(targets))
        assert.deepEqual(row.slice(4, 6), [result[i].value, 0])
      }
      plots = (await snapshot('round' + t, hash)).plots
    }
    emit('complete', { count: plots.length })
  } catch (e) {
    emit('failed', { t, error: String(e), stack: e.stack })
    throw e
  } finally {
    watch()
    await ev.stop()
  }
}
await onDev(run)
