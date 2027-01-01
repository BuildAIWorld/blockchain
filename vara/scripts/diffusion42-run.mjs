// EXP-0009, ABI 42. Never bind the public address book or operate a solo deployment.
import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
import { encodeRoute, worldId, worldNeighbors, worldPoint } from '@myaiworld/protocol'
import { u8aToHex } from '@polkadot/util'
import { onDev, submit } from './chain.mjs'
import { verifier40, payload } from './beacon.mjs'
import { signature } from './relay.mjs'
import { capture, types } from './activity-evidence.mjs'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { query } from '../dist/registry.js'
import { genesisPath, partitionCode } from './contract-release.mjs'
import lock from './foundation-contracts-v42-positions.json' with { type: 'json' }
import { blake2AsHex } from '@polkadot/util-crypto'

const point = (k) => {
  const { x, z } = worldPoint(k)
  return [x, z]
}
const scope = (k) => 1 + Math.floor(k / 2 ** 30) * 1024 + (Math.floor(k / 1024) % 1024)
const sites = [-85, 0, 85].flatMap((z) => [-85, 0, 85].map((x) => [x, z]))
const centers = sites.map((p) => worldId(...p))
const initial = centers.flatMap((k) =>
  [-1048576, 0, 1048576].flatMap((d) => [k + d - 1, k + d, k + d + 1]),
)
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
const schedule = [0, 3, 4, 5, 6, 7, 8, 9, 10, 10]
const count = [81, 82, 121, 153, 193, 241, 297, 361, 362, 362, 363]

async function run(ctx) {
  const { api, ws, alice, keyring } = ctx
  const [mode, root, label] = process.argv.slice(2)
  assert(process.argv.length === 5 && ['--inspect', '--walk'].includes(mode))
  const j = JSON.parse(readFileSync(genesisPath(sites, process.env.WORLD_INSTANCE)))
  const { peers, pin } = j
  assert(j.verified && !pin.control && pin.abi === 42 && pin.root.origin === root)
  assert.equal(pin.root.charter.founder, id(alice))
  assert.equal(j.first, (await api.rpc.chain.getBlockHash(1)).toHex())
  assert.equal(pin.network, api.genesisHash.toHex())
  assert.deepEqual(j.centers, sites)
  assert.deepEqual(
    j.codes,
    lock.map((r) => r.codeId),
  )
  const hash = (await api.rpc.chain.getFinalizedHead()).toHex()
  const view = await api.at(hash)
  async function verify(program, code) {
    const { active } = (await view.query.gearProgram.programStorage(program)).toJSON()
    assert.equal(active.codeId, code)
    assert.equal(active.state.initialized, null)
  }
  await verify(verifier40.address, verifier40.codeId)
  for (const [i, code] of j.codes.entries()) {
    assert.equal(
      peers[i],
      blake2AsHex(
        Buffer.concat([
          Buffer.from('program_from_user'),
          Buffer.from(code.slice(2) + root.slice(2), 'hex'),
        ]),
      ),
    )
    await verify(peers[i], code)
  }
  const ev = capture(
    ctx,
    {
      journal: { peers, pin: { abi: 42, root: { origin: root }, codes: j.codes } },
      hash,
      installed: j.codes,
    },
    label,
  )
  const { emit, encode, status, height, at, read } = ev
  const account = '//WorldDev//Parallel42//' + root + '//'
  const team = directions.map(([dx, dz], i) => ({
    dx,
    dz,
    pair: keyring.addFromUri(account + i),
  }))
  const courier = keyring.addFromUri(account + 'Courier')
  const guests = [2, 4, 6, 8].map((round) => ({
    round,
    pair: keyring.addFromUri(account + 'Birth' + round),
  }))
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
    const gas = Math.min(limit, Math.max(40000000000, Math.ceil(sim.min_limit * 1.35)))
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
    const body = lock[role].headers[name] + encode(type, values)
    return message(a.pair, peers[role], body, name, value, { role, values })
  }
  const keys = new Set(initial)
  async function snapshot(label, hash) {
    const q = (name, type, args = '') => read(4, name, type, args, hash)
    const origin = await q('WorldAtlas.Origin', '(u16,u16)')
    assert.deepEqual(origin, [7, 5])
    const [, active, n, , locations] = await q(
      'GeographyView.Territory',
      '(u32,u64,u64,u64,Vec<(i32,i32)>)',
    )
    assert.deepEqual(locations, sites)
    const pool = await q('GeographyView.Unallocated', '[u64;2]')
    const manifest = await q('Partitions.Manifest', '(u16,H256,Vec<(i32,i32)>,u32,u32,u32,H256)')
    assert.deepEqual(manifest.slice(0, 5), [42, partitionCode, [], 0, 0])
    assert.equal(n, keys.size)
    const plots = []
    for (const [area, ids] of Map.groupBy(
      [...keys].sort((a, b) => a - b),
      scope,
    )) {
      const program = await q('Partitions.Route', 'Option<H256>', encode('u32', area))
      await verify(program, partitionCode)
      const child = (i, type, args = '') =>
        query(
          { api, ws, owner: id(alice), program },
          '0x474d011026025c6a68761e760' + i + '000000' + args,
          hash,
          type,
        )
      const descriptor = await child(3, '(H256,H256,u32,u32,u32,H256)')
      assert.deepEqual(descriptor.slice(0, 3), [peers[4], root, area])
      for (let i = 0; i < ids.length; i += 32) {
        const part = ids.slice(i, i + 32)
        const arg = encode('Vec<(i32,i32)>', part.map(point))
        const rows = await child(1, 'Option<Vec<((i32,i32),[u8;46])>>', arg)
        const stock = await read(5, 'Estate.Page', types.stock, arg, hash)
        assert.deepEqual(
          rows.map(([p]) => worldId(...p)),
          part,
        )
        rows.forEach(([p, hex], j) => plots.push([worldId(...p), hex, stock[j]]))
      }
    }
    const territory = { centers, active, count: n }
    emit('snapshot', {
      label,
      hash,
      h: await height(hash),
      territory,
      origin,
      pool,
      plots,
      manifest,
    })
    console.log(label, n, hash)
    return plots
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
      assert(round === t && (h < end + 8 || t === 9))
      if (t === 9) {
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
        verifier40.address,
        payload(api, peers[4], t, pulse, sig),
        'proof',
        0,
        { ms, pulse, sig, observedMs: Date.now(), end },
      )
    }
    throw Error('no live round')
  }
  let prior = '0x' + '00'.repeat(32)
  async function evidence(hash, recover = false) {
    const area = 2 ** 31
    const program = await read(4, 'Partitions.Route', 'Option<H256>', encode('u32', area), hash)
    await verify(program, partitionCode)
    const child = (i, type, args = '') =>
      query(
        { api, ws, owner: id(alice), program },
        '0x474d011026025c6a68761e760' + i + '000000' + args,
        hash,
        type,
      )
    const descriptor = await child(3, '(H256,H256,u32,u32,u32,H256)')
    assert.deepEqual(descriptor.slice(0, 3), [peers[4], root, area])
    const [head, raw] = await child(5, 'Option<(H256,Bytes)>', encode('u32', t))
    const encoded = encode('(H256,u32,Bytes)', [prior, t, raw])
    assert.equal(
      head,
      '0x' + createHash('blake2s256').update(Buffer.from(encoded, 'hex')).digest('hex'),
    )
    prior = head
    const activity = '((u32,u32,u32),' + types.entries + ',H256,u32,u32,Option<H256>)'
    const snap = 'Option<(u32,u32,H256)>'
    const sample =
      '(' + [activity, 'u64', 'Option<[u8;48]>', types.movement, 'H256', snap, snap].join(',') + ')'
    const inner = (type) => type.slice(7, -1)
    const signed = 'Vec<(' + inner(types.terms) + ',' + inner(types.receipt) + ')>'
    const record = api.createType(
      '(H256,u32,' + inner(types.closed) + ',' + sample + ',' + signed + ')',
      Buffer.from(raw.slice(2), 'hex'),
    )
    assert.equal(record.toHex(), raw)
    const [world, round, closed, [a, ms, sig, moves, digest, first, last], orders] = record.toJSON()
    assert.deepEqual([world, round], [root, t])
    const extra = a[1]
    const inputs = [moves.length, digest, first, last]
    const summary = [2, ...a[0], extra.length, ...a.slice(2)]
    const witness = [ms, Math.ceil((ms - 1692803367000) / 3000) + 3, sig]
    assert.equal(orders.length, closed[3].length)
    emit(recover ? 'recovered' : 'round', {
      t,
      hash,
      closed,
      witness,
      inputs,
      summary,
      moves,
      extra,
      head,
      raw,
      orders,
    })
    for (const [i, [, owner, nonce]] of closed[3].entries()) {
      const key = encode('(H256,u128)', [owner, nonce])
      const row = await read(
        4,
        'Settlement.Receipt',
        'Option<(u8,u8,u32,(Vec<(i32,i32)>,Vec<u64>),u128,u128,u32)>',
        key,
        hash,
      )
      assert.deepEqual(row[3][1], [])
      row[3] = row[3][0].map((p) => worldId(...p))
      assert.deepEqual(row, orders[i][1])
      const order = await read(4, 'Settlement.Order', types.order, key, hash)
      assert.equal(order[2], row[4] + row[5])
      if (t === 9)
        assert(
          order[5].some(
            ([purpose, payer, value, status]) =>
              purpose === 2 && payer === owner && value === fee && status === 1,
          ),
        )
      for (const k of row[3]) {
        assert(!keys.has(k))
        keys.add(k)
      }
    }
    return orders
  }

  async function order(a, end, targets, h, round) {
    const [pos, revision] = await read(
      4,
      'WorldMobility.Position',
      'Option<((i32,i32),u64,u32,Option<(H256,u128)>)>',
      encode('u64', a.token),
    )
    const from = worldId(...pos)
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
    const values = [round + 1, a.token, [pos, revision]]
    const types = ['u128', 'u64', '((i32,i32),u64)']
    let value = fee * targets.length
    if (path.length > 1) {
      const { steps, packed } = encodeRoute(path)
      const route = [steps, [...packed]]
      const [last, fare] = await read(
        4,
        'WorldMobility.QuoteRoute',
        'Option<((i32,i32),u128)>',
        encode('((i32,i32),(u16,Vec<u8>))', [pos, route]),
      )
      assert.equal(worldId(...last), end)
      value += Number(fare)
      values.push(route)
      types.push('(u16,Vec<u8>)')
    }
    if (targets.length) {
      values.push([round, targets.map(point)])
      types.push('(u32,Vec<(i32,i32)>)')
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
    assert.equal(end0, 0)
    for (t = 1; t < next; t++) await evidence(anchor, true)
    t = 0
    let plots = await snapshot(next === 1 ? 'baseline' : 'round' + (next - 1), anchor)
    const zero = encode('u32', 0)
    for (const [name, type] of [
      ['Rounds.Inputs', types.inputs],
      ['Rounds.Witness', types.witness],
      ['WorldActivity.Summary', types.summary],
    ])
      await read(4, name, type, zero, anchor)
    const eligible = plots
      .filter(
        ([k, b]) =>
          initial.includes(k) && [1, 2].includes(Buffer.from(b.slice(2), 'hex').readInt8(18)),
      )
      .map(([k]) => k)
    const center = centers.find((k) =>
      eligible.some(
        (p) => Math.abs(point(k)[0] - point(p)[0]) <= 1 && Math.abs(point(k)[1] - point(p)[1]) <= 1,
      ),
    )
    console.log('Chosen slot', centers.indexOf(center))
    const start = eligible.find(
      (k) =>
        Math.abs(point(center)[0] - point(k)[0]) <= 1 &&
        Math.abs(point(center)[1] - point(k)[1]) <= 1,
    )
    const { x, z } = worldPoint(center)
    const cell = (dx, dz) => worldId(x + dx, z + dz)
    console.log('World', root, x, z, 'next', next, 'deadline', end0)
    if (mode === '--inspect') return
    assert.equal(next, Number(process.env.A0_NEXT ?? 1))
    assert.equal(end0, 0)
    assert(next >= 1 && next <= 10 && size === count[next - 1])
    team.forEach((a) => {
      a.start = start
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
              '(u128,(i32,i32),Text,u32,u8,u32,u32,(u32,u32),Option<(u32,H256)>)',
              [
                1,
                point(a.start),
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
            ? [[scout, cell(1, 1), [first]]]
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
                  '(u128,(i32,i32),Text,u32,u8,u32,u32,(u32,u32),Option<(u32,H256)>)',
                  [
                    1,
                    point(eligible[(t / 2) % eligible.length]),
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
      const settled = await evidence(hash)
      assert.equal(settled.length, plans.length)
      assert.equal(keys.size, count[t])
      plots = await snapshot('round' + t, hash)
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
