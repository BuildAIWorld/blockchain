// EXP-0006. Signed only on the checked ABI 33 test manifest. Never a solo account.
import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
import { encodeRoute, worldNeighbors } from '@myaiworld/protocol'
import { u8aToHex } from '@polkadot/util'
import { onDev, submit } from './chain.mjs'
import { payload, beacon } from './beacon.mjs'
import { signature } from './relay.mjs'
import { inspectActivity } from './activity-deploy.mjs'
import { capture, types } from './activity-evidence.mjs'
import lock from './foundation-contracts-v33.json' with { type: 'json' }

const unit = 1e12,
  fee = 1e10,
  scope = [0, 1]
const wallet = (pair) => u8aToHex(pair.publicKey)
const range = (n) => Array.from({ length: n }, (_, i) => i)
const labels = [
  'setup',
  'single',
  'birth',
  'stationary',
  'harvest-prepare',
  'partial',
  'competition-late',
  'full',
  'expiry',
  'north',
  'south',
  'west',
  'northwest',
  'saturation',
]
function route(from, allowed, goals) {
  const prev = new Map([[from, null]])
  for (const [p] of prev) {
    if (goals.has(p)) {
      const path = []
      for (let i = p; i !== null; i = prev.get(i)) path.unshift(i)
      return path
    }
    for (const q of worldNeighbors(p)) if (allowed.has(q) && !prev.has(q)) prev.set(q, p)
  }
  throw Error('unreachable frontier')
}
async function run(ctx) {
  const { api, ws, keyring, alice } = ctx
  const [root, run, firstText, lastText] = process.argv.slice(2)
  const first = Number(firstText),
    last = Number(lastText)
  assert(
    Number.isInteger(first) &&
      Number.isInteger(last) &&
      first >= 0 &&
      first <= last &&
      last < labels.length,
  )
  const checked = await inspectActivity(ctx)
  const { peers, pin } = checked.journal
  assert.equal(root, pin.root.origin)
  const ev = capture(ctx, checked, run)
  const { read, encode, emit, at, height, snapshot, status } = ev
  console.log(ev.path)
  const best = async () => (await api.rpc.chain.getBlockHash()).toHex()
  const group = range(8).map((i) => keyring.addFromUri('//WorldDev//Terrain33//' + i))
  const courier = group[7]
  const payer = wallet(courier)
  const pending = new Set()
  let t = first
  const Q = (role, name, type, args = '', hash) => read(role, name, type, args, hash)
  const world = (name, type, args = '', hash) => Q(4, name, type, args, hash)
  const tok = (i) => Q(3, 'Residents.TokenOf', 'u64', wallet(group[i]).slice(2))
  const pos = async (i) =>
    world(
      'WorldMobility.Position',
      'Option<(u64,u64,u32,Option<(H256,u128)>)>',
      encode('u64', await tok(i)),
    )
  const deadline = async () => (await height(await at())) + 100
  const price = api.consts.gearGas.blockGasLimit.toNumber()
  async function tx(pair, call, name, info = {}) {
    ev.check()
    const owner = wallet(pair)
    emit('intent', { t, name, owner, ...info })
    let hash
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
    console.log('Final', t, h, name, ids.length, paid)
    if (name !== 'fund') assert(ids.length)
    return hash
  }
  async function send(i, role, name, type, values, value = 0) {
    assert(lock[role].headers[name])
    const body = lock[role].headers[name] + encode(type, values)
    const pair = group[i]
    const sim = await ws.send('gear_calculateGasForHandle', [
      wallet(pair),
      peers[role],
      body,
      value,
      true,
    ])
    const gas = Math.min(price, Math.ceil(sim.min_limit * 1.45))
    assert(sim.min_limit > 0 && sim.min_limit <= price)
    const hash = await tx(
      pair,
      api.tx.gear.sendMessage(peers[role], body, gas, value, true),
      name,
      { role, body, value, gas, sim, values },
    )
    const args = encode('(H256,u128)', [wallet(pair), values[0]])
    const receipt = await Q(role, 'Settlement.Receipt', types.receipt, args, hash)
    emit('receipt', { t, name, hash, role, owner: wallet(pair), nonce: values[0], receipt })
    return receipt
  }
  async function proof(end, repeat = false) {
    const key = encode('u32', t)
    for (let i = 0; i < 120; i++) {
      const hash = await best()
      const now = await height(hash)
      if (now >= end + 8 && !repeat) throw Error('expired without proof')
      if (now < end + 2) {
        await wait(450)
        continue
      }
      const [ms, pulse, old] = await world('Rounds.Witness', types.witness, key, hash)
      assert.equal(pulse, Math.ceil((ms - 1692803367000) / 3000) + 3)
      let sig = old
      if (!repeat) {
        assert(!old)
        try {
          sig = await signature(pulse)
        } catch (e) {
          emit('retry', { t, pulse, error: String(e) })
          await wait(350)
          continue
        }
      }
      assert(sig)
      const body = payload(api, peers[4], t, pulse, sig)
      const sim = await ws.send('gear_calculateGasForHandle', [
        payer,
        beacon.address,
        body,
        0,
        true,
      ])
      assert(sim.min_limit > 0 && sim.min_limit <= price)
      const gas = Math.min(price, Math.ceil(sim.min_limit * 1.15))
      return tx(
        courier,
        api.tx.gear.sendMessage(beacon.address, body, gas, 0, true),
        repeat ? 'repeat' : 'proof',
        { body, ms, pulse, sig, gas, sim },
      )
    }
    throw Error('clock stalled')
  }
  await ev.start()
  try {
    const [h, round, end] = await status()
    assert.equal(end, 0)
    assert.equal(round, Math.max(first, 1))
    const territory = await world('GeographyView.Territory', '(u32,u64,u32,u64,u64,Vec<u64>)')
    const origin = await world('WorldAtlas.Origin', '(u16,u16,u32,H256,u32,u32)')
    const c = territory[5][0],
      cell = (x, z) => c + x + 256 * z
    assert(c % 256 > 16 && c % 256 < 230 && c > 256 * 16)
    const starts = [c + 1, c + 1, c + 1, c + 1, c, c + 256, c - 1]
    const watch = new Set([...starts, c + 2])
    emit('plan', { h, first, last, labels, origin, territory, starts, actors: group.map(wallet) })
    let state = await snapshot('before', await at(), watch, true)
    const birth = async (i) =>
      send(
        i,
        3,
        'Birth.Apply',
        '(u128,u64,Text,u32,u8,u32,u32,(u32,u32),Option<(u32,H256)>)',
        [
          1,
          starts[i],
          ['东岬', '南川', '西岭', '北原', '溪谷', '沙洲', '山泉'][i],
          24,
          0,
          1,
          await deadline(),
          scope,
          null,
        ],
        unit,
      )
    async function ride(i, path) {
      const [from, rev] = await pos(i)
      assert.equal(from, path[0])
      if (path.length === 1) return [[from, rev], [0, []], 0]
      const { steps, packed } = encodeRoute(path)
      const route = [steps, [...packed]]
      const [last, fare] = await world(
        'WorldMobility.QuoteRoute',
        'Option<(u64,u128)>',
        encode('(u64,(u16,Vec<u8>))', [from, route]),
      )
      assert.equal(last, path.at(-1))
      return [[from, rev], route, Number(fare)]
    }
    async function buy(i, n, ids) {
      const trip = await ride(i, ids)
      return send(
        i,
        5,
        'Operations.Buy',
        '(u128,u64,Vec<u64>,(u64,u32),u32,Vec<u8>,(u32,u32),((u64,u64),(u16,Vec<u8>),u128))',
        [n, await tok(i), ids, [1, 1], await deadline(), [0], scope, trip],
        unit * ids.length + trip[2],
      )
    }
    const harvest = async (i, n, k, amount, bad = false) => {
      const p = starts[i]
      const [row] = await Q(5, 'Estate.Page', types.stock, encode('Vec<u64>', [p]))
      return send(
        i,
        5,
        'Operations.Harvest',
        '(u128,u64,u64,u8,u32,u32,u64,(u64,u32),u32,(u32,u32))',
        [
          n,
          await tok(i),
          p,
          k,
          row[k + 2] + Number(bad),
          amount,
          row[1],
          [1, 1],
          await deadline(),
          scope,
        ],
      )
    }
    async function setup() {
      assert.equal(state.plots.length, 108)
      const transfers = []
      for (const pair of group) {
        const free = (await api.query.system.account(pair.publicKey)).data.free.toBigInt()
        if (free < 1000n * BigInt(unit))
          transfers.push(api.tx.balances.transferKeepAlive(pair.publicKey, 2000 * unit))
      }
      if (transfers.length) await tx(alice, api.tx.utility.batchAll(transfers), 'fund')
      for (const ids of [
        [0, 1, 2],
        [3, 5, 6],
      ])
        await Promise.all(
          ids.map(async (i) => {
            if (!(await tok(i))) assert.equal((await birth(i))[1], 2)
          }),
        )
      assert.equal(await tok(4), 0)
      const p = starts[5]
      const stock = async () => (await Q(5, 'Estate.Page', types.stock, encode('Vec<u64>', [p])))[0]
      if (!(await stock())[0]) assert.equal((await buy(5, 2, [p]))[1], 2)
      for (const k of [0, 1]) {
        const inv = await Q(5, 'Estate.Inventory', '(u64,u64,u64)', encode('u64', await tok(5)))
        if (!inv[1 + k]) assert.equal((await harvest(5, 3 + k, k, 2 - k))[1], 2)
      }
      state = await snapshot('ready', await at(), watch)
    }
    if (!first) await setup()
    function plans() {
      if (t <= 6) {
        const ids = range(8).map((k) => cell(t + 1, k - 4))
        return t === 6
          ? [
              [0, ids],
              [1, ids.slice(1, 6)],
            ]
          : [[0, ids]]
      }
      if (t === 13)
        return range(4).map((i) => [
          i,
          range(16)
            .map((k) => cell(-6 + (k % 8), -4 + 2 * i + (k >> 3)))
            .filter((id) => !state.plots.some((p) => p[0] === id)),
        ])
      if (t === 8) return [[0, [cell(16, 0)]]]
      const [x, z, axis] = {
        7: [8, -4, 'x'],
        9: [2, -12, 'z'],
        10: [2, 4, 'z'],
        11: [-6, -12, 'x'],
        12: [-6, 4, 'x'],
      }[t]
      return range(4).map((i) => [
        i,
        range(16).map((k) =>
          axis === 'x'
            ? cell(x + (k % 8), z + 2 * i + (k >> 3))
            : cell(x + 2 * i + (k >> 3), z + (k % 8)),
        ),
      ])
    }
    async function register([i, ids]) {
      const token = await tok(i)
      const path = route(
        (await pos(i))[0],
        new Set(state.plots.map((p) => p[0])),
        new Set(ids.flatMap((id) => worldNeighbors(id))),
      )
      const [start, journey, fare] = await ride(i, path)
      const moving = !!journey[0]
      return send(
        i,
        4,
        moving ? 'WorldExploration.MoveAndRegister' : 'WorldExploration.Register',
        '(u128,u64,(u64,u64),' +
          (moving ? '(u16,Vec<u8>),' : '') +
          '(u32,Vec<u64>),(u64,u32,u16,u8,u32),(u32,u32))',
        [
          100 + t,
          token,
          start,
          ...(moving ? [journey] : []),
          [t, ids],
          [1, 1, 1, 1, await deadline()],
          scope,
        ],
        fee * ids.length + fare,
      )
    }
    async function waitFor(target) {
      for (let i = 0; i < 180; i++) {
        if ((await height(await best())) >= target) return
        await wait(400)
      }
      throw Error('height not reached')
    }
    // Distinct resources avoid racing two updates to the same remaining balance.
    async function loadTest() {
      const available = state.plots.flatMap(([id, , sale], i) =>
        sale
          ? []
          : [0, 1].flatMap((k) => {
              const [owner, revision, wood, ore] = state.stock[i]
              const remaining = [wood, ore][k]
              return !owner && remaining > 0 ? [[id, k, remaining, revision]] : []
            }),
      )
      assert(available.length >= 65, 'not enough distinct public stocks')
      const deadlineAt = await deadline()
      const groups = []
      for (const i of range(5)) {
        const pair = group[i],
          token = await tok(i)
        const items = []
        for (const j of range(13)) {
          const [id, k, amount, rev] = available[i * 13 + j]
          const values = [
            2000 + 13 * i + j,
            token,
            id,
            k,
            amount,
            1,
            rev,
            [1, 1],
            deadlineAt,
            scope,
          ]
          const body =
            lock[5].headers['Operations.Harvest'] +
            encode('(u128,u64,u64,u8,u32,u32,u64,(u64,u32),u32,(u32,u32))', values)
          const sim = await ws.send('gear_calculateGasForHandle', [
            wallet(pair),
            peers[5],
            body,
            0,
            true,
          ])
          const gas = Math.ceil(sim.min_limit * 1.35)
          assert(sim.min_limit > 0 && sim.burned > 0)
          items.push({ body, gas, sim, values })
        }
        assert(items.reduce((v, x) => v + x.gas, 0) < price)
        groups.push({ pair, items })
      }
      return groups
    }
    let load
    async function harvestBatch({ pair, items }, target) {
      await waitFor(target)
      const calls = items.map(({ body, gas }) =>
        api.tx.gear.sendMessage(peers[5], body, gas, 0, true),
      )
      const hash = await tx(pair, api.tx.utility.batchAll(calls), 'harvestBatch', {
        role: 5,
        items,
      })
      for (const {
        values: [nonce],
      } of items) {
        const receipt = await Q(
          5,
          'Settlement.Receipt',
          types.receipt,
          encode('(H256,u128)', [wallet(pair), nonce]),
          hash,
        )
        emit('receipt', {
          t,
          name: 'Operations.Harvest',
          role: 5,
          owner: wallet(pair),
          nonce,
          hash,
          receipt,
        })
      }
    }
    async function business(end) {
      if (t === 13) return Promise.all(load.map((g, i) => harvestBatch(g, end - 8 + i)))
      if (t === 2) return birth(4)
      if (t === 3) return buy(4, 2, [c])
      if (t === 4) {
        const a = harvest(4, 3, 0, 2)
        await waitFor(end - 5)
        const b = send(
          5,
          5,
          'Operations.PrepareLand',
          '(u128,u64,u64,u64,(u64,u32),u32,(u32,u32))',
          [5, await tok(5), starts[5], 1, [1, 1], await deadline(), scope],
        )
        return Promise.all([a, b])
      }
      if (t === 5) return Promise.all([buy(4, 4, [c, c + 1]), harvest(5, 6, 0, 1, true)])
      if (t === 6) {
        await waitFor(end)
        return buy(6, 2, [starts[6]])
      }
    }
    async function evidence(t, hash) {
      const k = encode('u32', t)
      const q = (name, type, args = k) => world(name, type, args, hash)
      const closed = await q('WorldAtlas.ClosedRound', types.closed)
      const summary = await q('WorldActivity.Summary', types.summary)
      const inputs = await q('Rounds.Inputs', types.inputs)
      const witness = await q('Rounds.Witness', types.witness)
      async function pages(name, type, count) {
        const rows = []
        for (let start = 0; start < count; start += 32)
          rows.push(...(await q(name, type, encode('(u32,u32)', [t, start]))))
        assert.equal(rows.length, count)
        return rows
      }
      const entries = await pages('WorldActivity.Entries', types.entries, summary[4])
      const moves = await pages('Rounds.Activity', types.movement, inputs[0])
      const orders = []
      for (const [token, payer, nonce] of closed[3]) {
        const args = encode('(H256,u128)', [payer, nonce])
        const receipt = await q('Settlement.Receipt', types.receipt, args)
        const terms = await q('Settlement.OrderTerms', types.terms, args)
        const order = await q('Settlement.Order', types.order, args)
        orders.push({ token, payer, nonce, receipt, terms, order })
      }
      const logs = []
      for (const role of [3, 5]) {
        const count = await Q(role, 'ActivityLog.Count', 'u64', '', hash)
        for (let start = 0; start < count; start += 32) {
          const page = await Q(role, 'ActivityLog.Page', types.log, encode('u64', start), hash)
          for (const row of page) logs.push([peers[role], ...row])
        }
      }
      emit('round', { t, hash, closed, summary, inputs, witness, moves, entries, orders, logs })
      console.log(
        'Round',
        t,
        closed.slice(0, 2),
        entries.map((e) => [e[2], e[6], e[7]]),
        moves.length,
      )
      return closed
    }
    for (t = Math.max(1, first); t <= last; t++) {
      if (t === 13) load = await loadTest()
      const batch = plans()
      emit('batch', { t, batch })
      const launches = Promise.all(batch.map(register))
      pending.add(launches)
      launches.catch(() => {})
      let end
      for (let i = 0; i < 75; i++) {
        const [, n, e] = await status(await best())
        assert.equal(n, t)
        if (e) {
          end = e
          break
        }
        await wait(500)
      }
      assert(end, 'registration did not open')
      const jobs = business(end)
      pending.add(jobs)
      jobs.catch(() => {})
      if (t === 8) {
        await waitFor(end + 8)
        await send(7, 4, 'Rounds.Expire', '(u128,u32)', [1000 + t, t])
      } else await proof(end)
      await Promise.all([launches, jobs])
      pending.clear()
      let hash = await at()
      for (let j = 0; j < 30 && (await status(hash))[1] === t; j++) {
        await wait(900)
        hash = await at()
      }
      assert.equal((await status(hash))[1], t + 1)
      const closed = await evidence(t, hash)
      let closeHash = hash
      while ((await height(closeHash)) > closed[1])
        closeHash = (await api.rpc.chain.getHeader(closeHash)).parentHash.toHex()
      assert.equal(await height(closeHash), closed[1])
      const fresh = new Set([...watch, ...batch.flatMap((p) => p[1])])
      state = await snapshot('close-' + t, closeHash, fresh)
      if (t === 1) {
        await proof(end, true)
        assert.deepEqual(
          await world('WorldAtlas.ClosedRound', types.closed, encode('u32', 1)),
          closed,
        )
      }
      assert.equal(!!closed[4], t !== 8)
      assert.equal(closed[3].length, batch.length)
    }
    if (last > 0) await snapshot('after', await at(), watch, true)
  } catch (e) {
    emit('failed', { t, error: String(e), stack: e.stack })
    throw e
  } finally {
    await Promise.allSettled(pending)
    await ev.stop()
  }
}
assert.equal(process.argv.length, 6)
await onDev(run)
