import { submit } from './chain.mjs'
import { openFoundation, gameQuote, VARA_LOCAL } from '../dist/index.js'
import { mapReader } from '../dist/foundationMap.js'
import { worldPoint as pt, worldId as id } from '@myaiworld/protocol'
import { u8aToHex } from '@polkadot/util'
import { randomBytes } from 'node:crypto'
import { withProjectNode } from './project-node.mjs'
import { deploy, gamePrograms } from './foundation-deploy.mjs'
import { buildPrograms } from './foundation-build.mjs'
import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
const builds = gamePrograms(buildPrograms())
await withProjectNode(async (ctx) => {
  const { api, ws, keyring } = ctx
  const session = await deploy(ctx, builds)
  const pin = {
    registry: session.address(0),
    world: u8aToHex(session.salt),
    first: (await api.rpc.chain.getBlockHash(1)).toHex(),
  }
  assert.equal((await api.rpc.chain.getBlockHash(1)).toHex(), pin.first)
  assert.equal(api.genesisHash.toHex(), VARA_LOCAL)
  const open = async (name) => {
    const pair = keyring.addFromUri('//' + name)
    const owner = u8aToHex(pair.publicKey)
    const c = await openFoundation({ api, ws, owner }, pin)
    const read = mapReader(c)
    const map = async () => read(await c.snapshot())
    return { name, pair, owner, c, map }
  }

  const initial = await (await open('Bob')).map()
  const { x: X, z: Z } = pt(initial.plots[0].id)
  const defs = ['Bob', 'Charlie', 'Dave', 'Eve'].map((name, i) => [
    name,
    X + [0, 1, 2, 1][i],
    Z,
    'Survey ' + name,
    24,
  ])
  const team = await Promise.all(
    defs.map(async ([name, x, z, n, model]) => ({
      ...(await open(name)),
      x,
      z,
      n,
      model,
    })),
  )
  const nonce = () => BigInt('0x' + randomBytes(15).toString('hex'))
  const balance = async (a) =>
    (await api.derive.balances.all(a.pair.address)).availableBalance.toBigInt()
  const show = (...args) => console.log(new Date().toISOString().slice(11, 19), ...args)
  const prep = async (a, s, action) => {
    const q = await gameQuote(a.c, s, action)
    assert.equal(q.program, a.c.peers[q.role])

    const sim = await ws.send('gear_calculateGasForHandle', [
      a.owner,
      q.program,
      q.payload,
      Number(q.value),
      true,
    ])
    const gas = Math.ceil(sim.min_limit * 1.25)
    assert(
      Number.isSafeInteger(gas) && gas > 0 && gas <= api.consts.gearGas.blockGasLimit.toNumber(),
    )
    const tx = api.tx.gear.sendMessage(q.program, q.payload, gas, q.value, true)
    const reserve =
      (await tx.paymentInfo(a.pair.address)).partialFee.toBigInt() +
      BigInt(gas) * 100n +
      q.value +
      api.consts.balances.existentialDeposit.toBigInt()
    const funds = await balance(a)
    show(
      a.name,
      'min',
      sim.min_limit,
      'max cost',
      Number(reserve) / 1e12,
      'available',
      Number(funds) / 1e12,
    )
    assert(reserve < funds)
    return { tx, q, a, gas: sim.min_limit }
  }
  const send = async ({ tx, q, a }) => {
    const events = await submit(tx, a.pair, undefined, () =>
      show(a.name, 'in block', q.nonce.toString()),
    )
    assert(
      events.some(
        (e) =>
          e.section === 'gear' && e.method === 'MessageQueued' && e.data[2].toHex() === q.program,
      ),
    )
  }
  const receipt = async ({ q, a }) => {
    const s = await a.c.snapshot()
    return await s.read(
      q.role,
      'Settlement.Receipt',
      'Option<(u8,u8,u32,Vec<u64>,u128,u128,u32)>',
      s.encode('(H256,u128)', [a.owner, q.nonce]),
    )
  }

  for (const a of team)
    if ((await balance(a)) < 500n * 10n ** 12n)
      await submit(
        api.tx.balances.transferKeepAlive(a.pair.publicKey, 3000n * 10n ** 12n),
        keyring.addFromUri('//Alice'),
      )
  const first = await team[0].map()
  show(first.block, first.round, first.plots.length, first.population)
  const birth = async (a) => {
    const s = await a.c.snapshot(),
      tile = id(a.x, a.z)
    const m = await s.read(
      3,
      'Residents.Handovers',
      '(u64,bool,Option<(u64,H256,H256,u64,u32)>,Vec<(u64,H256,H256,u64,u32)>,u32)',
      a.owner.slice(2),
    )
    if (m[1]) {
      const curr = await a.map()
      assert.equal(curr.person?.name, a.n)
      return null
    }
    const tileData = first.plots.find((p) => p.id === tile)
    show(a.n, tileData?.elevation, tile)
    assert(tileData && [1, 2].includes(tileData.elevation))
    return prep(a, s, {
      kind: 'birth',
      nonce: nonce(),
      tile,
      name: a.n,
      model: a.model,
      gender: 0,
      until: first.block + 100,
    })
  }
  const births = (await Promise.all(team.map(birth))).filter(Boolean)

  await Promise.all(births.map(send))
  assert.equal(births.length, 4)
  const { encodeRoute } = await import('@myaiworld/protocol')
  for (const a of team) {
    const m = await a.map()
    assert.equal(m.person.name, a.n)
    a.serial = m.person.serial
    a.epoch = m.person.controllerVersion
  }
  const status = async (s) =>
    s.read(
      4,
      'Rounds.Status',
      '(u32,u32,u32,u64,u128,Vec<u64>,Option<(u32,Vec<u64>,u128)>)',
      s.encode('u64', 0),
    )
  async function drive(a, x, z, targets, m) {
    const s = await a.c.snapshot(),
      p = await s.read(
        4,
        'WorldMobility.Position',
        'Option<(u64,u64,u32,Option<(H256,u128)>)>',
        s.encode('u64', a.serial),
      )
    let { x: u, z: v } = pt(p[0])
    const path = [p[0]]
    while (u !== x) {
      u += Math.sign(x - u)
      path.push(id(u, v))
    }
    while (v !== z) {
      v += Math.sign(z - v)
      path.push(id(u, v))
    }
    let fare = 0n
    if (path.length > 1) {
      const { start, steps, packed } = encodeRoute(path)
      const q = await s.read(
        4,
        'WorldMobility.QuoteRoute',
        'Option<(u64,u128)>',
        s.encode('(u64,(u16,Vec<u8>))', [start, [steps, Array.from(packed)]]),
      )
      assert(q && q[0] === path.at(-1))
      fare = BigInt(q[1])
    }
    return {
      ...(await prep(a, s, {
        kind: 'travel',
        nonce: nonce(),
        token: a.serial,
        epoch: a.epoch,
        path,
        revision: BigInt(p[1]),
        targets,
        round: m.round,
        until: m.block + 100,
        fare,
      })),
      targets,
    }
  }
  const line = (x, z, d) => Array.from({ length: 10 }, (_, i) => id(x + i * d, z))
  async function wave(k) {
    const m = await team[0].map()
    assert(!m.deadline)
    const z = Z - k
    let jobs = await Promise.all(
      k === 0
        ? [
            drive(team[0], X, Z, line(X - 1, Z, -1), m),
            drive(team[2], X + 2, Z, line(X + 3, Z, 1), m),
          ]
        : [X - 1, X, X + 10].map((x, i) =>
            drive(team[i], x, z + 1, line(x, z, i === 0 ? -1 : 1), m),
          ),
    )
    if (k === 13) jobs.push(await drive(team[3], X, z + 1, [id(X, z), id(X + 1, z)], m))
    const expected = jobs.flatMap((j) => j.targets)
    assert.equal(expected.length, k === 13 ? 32 : k ? 30 : 20)
    show('wave', k, m.round, m.block, m.plots.length)
    await Promise.all(
      jobs.map(async (job, i) => {
        if (i) await wait(3500)
        return send(job)
      }),
    )
    for (let i = 0; i < 48; i++) {
      const s = await team[0].c.snapshot(),
        [height, round, deadline, n] = await status(s)
      if (round > m.round || !deadline || height > deadline + 3) {
        const results = await Promise.all(jobs.map(receipt))
        const totals = await s.read(5, 'Estate.Totals', '(u64,u64,u64,[u64;2])')
        const samples = await s.read(
          4,
          'Rounds.Inputs',
          '(u32,H256,Option<(u32,u32,H256)>,Option<(u32,u32,H256)>)',
          s.encode('u32', m.round),
        )
        show(
          'final',
          height,
          deadline,
          n,
          'receipts',
          results,
          'totals',
          totals,
          'samples',
          samples,
        )
        assert.equal(round, m.round + 1)
        assert.equal(n, m.plots.length + new Set(expected).size)
        assert.equal(totals[0], n)
        assert.equal(samples[3][0] - samples[2][0], 2)
        assert.equal(
          results.reduce((a, r) => a + BigInt(r[5]), 0n),
          k === 13 ? 20000000000n : 0n,
        )
        assert.equal(results.flatMap((r) => r[3]).length, new Set(expected).size)
        assert.deepEqual(new Set(results.flatMap((r) => r[3])), new Set(expected))
        for (const [j, r] of results.entries()) {
          assert.equal(r[1], 2)
          assert(r[3].every((id) => jobs[j].targets.includes(id)))
        }
        return
      }
      await wait(1500)
    }
    throw Error('timeout')
  }
  for (let k = 0; k <= 13; k++) await wave(k)
  console.log('M005 workload complete', pin)
})
