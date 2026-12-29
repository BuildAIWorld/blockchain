// ABI 40 public-account tests and read-only ABI 39 audit. Never use a solo journal, SDK binding or non-DEV RPC.
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { setTimeout as wait } from 'node:timers/promises'
import { u8aToHex } from '@polkadot/util'
import { blake2AsHex } from '@polkadot/util-crypto'
import { query } from '../dist/registry.js'
import { onDev, submit } from './chain.mjs'
import {
  artifacts,
  deployCheck,
  partitionPath,
  coordinatePath,
  initialCoordinatePath,
  reader,
  verifyOrigins,
} from './contract-release.mjs'
import { verifier37, verifier40, payload, verify } from './beacon.mjs'
import { signature } from './relay.mjs'
import { types, statusType } from './activity-evidence.mjs'
import base from './game-dev-v38-solo.json' with { type: 'json' }
import current from './foundation-contracts-v40.json' with { type: 'json' }
import previous from './foundation-contracts-v39.json' with { type: 'json' }

const legacy = process.argv[2] === '--inspect-39'
// First candidate used stale self-call headers. Only permit finalized reads.
const initial = process.argv[2] === '--inspect-40a'
const version = legacy ? 39 : 40
const lock = legacy ? previous : structuredClone(current)
if (initial) {
  lock[4].codeId = '0x0a2d919cda3046b1b6c3a34d34be28e9026d6c73dee1ead519d3b470064ac930'
  lock[4].bytes = 305618
}
const beacon = legacy ? verifier37 : verifier40
const codeId = legacy
  ? '0x9133f6ca917cc87099810f27b4d456b1f4018a6ed12f5e2266820aeca3e1a35f'
  : '0x627ac5e0b77deaeea4282d31ec56a1e1f60bd0cb1171a42e6b9814d9f25cfd13'
const prefix = legacy ? '0x474d0110bc0c6f7f2b31cb23' : '0x474d011026025c6a68761e76'
// Normalize the live ABI into the canonical row order used by archive proofs.
const plot = legacy ? 'u64' : '(i32,i32)'
const list = 'Vec<' + plot + '>'
const point = (k) => (legacy ? k : [(k % 1048576) - 524288, Math.floor(k / 1048576) - 524288])
const keyOf = (p) => {
  if (legacy) return p
  assert(p.length === 2 && p.every((n) => Number.isInteger(n) && n >= -524288 && n < 524288))
  return (p[1] + 524288) * 1048576 + p[0] + 524288
}
const scope = (k) => 1 + Math.floor(k / 2 ** 30) * 1024 + (Math.floor(k / 1024) % 1024)
const unit = 1e12
const fee = 1e10
const mode = legacy || initial ? '--inspect' : process.argv[2]
assert(
  process.argv.length === 3 &&
    [
      '--deploy',
      '--inspect',
      '--flush',
      '--play',
      '--expire',
      '--walk',
      '--seam',
      '--replay',
    ].includes(mode),
)

await onDev(async (ctx) => {
  const { api, ws, alice } = ctx
  const first = (await api.rpc.chain.getBlockHash(1)).toHex()
  assert.equal(first, base.block)
  const seam = mode === '--seam'
  const signer = seam ? ctx.aurora : alice
  const owner = u8aToHex(signer.publicKey)
  if (mode === '--deploy') {
    artifacts(lock)
    await verify(ctx, beacon)
  }
  const client = await api.at(await api.rpc.chain.getFinalizedHead())
  assert.equal(
    (await client.query.gearProgram.programStorage(beacon.address)).toJSON().active.codeId,
    beacon.codeId,
  )
  if (mode === '--deploy') {
    const child = readFileSync('contracts/target/wasm32v1-none/release/world_partition.wasm')
    assert.equal(blake2AsHex(child), codeId)
    if ((await client.query.gearProgram.originalCodeStorage(codeId)).isNone)
      await submit(api.tx.gear.uploadCode(u8aToHex(child)), alice, (h) =>
        console.log('Storage code', h),
      )
    assert((await api.query.gearProgram.originalCodeStorage(codeId)).isSome)
    await deployCheck(ctx, version)
  }
  const j = JSON.parse(
    readFileSync(legacy ? partitionPath : initial ? initialCoordinatePath : coordinatePath),
  )
  assert(j.verified && j.first === first && j.pin.network === api.genesisHash.toHex())
  assert(
    j.pin.abi === version &&
      !j.pin.control &&
      j.pin.root.charter.founder === u8aToHex(alice.publicKey),
  )
  assert.deepEqual(
    j.codes,
    lock.map((p) => p.codeId),
  )
  const { peers, pin } = j
  const { at, read, encode, height } = reader(ctx, peers, lock)
  const anchor = await at()
  const view = await api.at(anchor)
  for (const [i, program] of peers.entries()) {
    assert.equal(
      program,
      blake2AsHex(
        Buffer.concat([
          Buffer.from('program_from_user'),
          Buffer.from(j.codes[i].slice(2) + pin.root.origin.slice(2), 'hex'),
        ]),
      ),
    )
    const p = (await view.query.gearProgram.programStorage(program)).toJSON().active
    assert.equal(p.codeId, j.codes[i])
    assert.equal(p.state.initialized, null)
  }
  const world = (method, type, args = '', hash) => read(4, method, type, args, hash)
  const state = async (h) => {
    const m = await world('Partitions.Manifest', '(u16,H256,' + list + ',u32,u32,u32,H256)', '', h)
    m[2] = m[2].map(keyOf)
    return m
  }
  const plots = (ids) => encode(list, ids.map(point))
  const settlement = async (key, h) => {
    const receipt = await world(
      'Settlement.Receipt',
      legacy ? types.receipt : 'Option<(u8,u8,u32,(Vec<(i32,i32)>,Vec<u64>),u128,u128,u32)>',
      key,
      h,
    )
    if (receipt && !legacy) {
      assert.deepEqual(receipt[3][1], [])
      receipt[3] = receipt[3][0].map(keyOf)
    }
    return receipt
  }
  const status = (h) =>
    world('Rounds.Status', statusType.replaceAll('Vec<u64>', list), encode('u64', 0), h)
  const territory = (h) => world('GeographyView.Territory', '(u32,u64,u64,u64,' + list + ')', '', h)
  const target = (r, h) => world('Partitions.Route', 'Option<H256>', encode('u32', r), h)
  const childRead = (program, id, type, args, h) =>
    query({ api, ws, owner, program }, prefix + '0' + id + '000000' + args, h, type)
  const m = await state(anchor)
  assert.deepEqual(m.slice(0, 2), [version, codeId])
  const [, cap, total, , origins] = await territory(anchor)
  const centers = origins.map(keyOf)
  const cells = async (actor, ids, h) => {
    const result = await childRead(actor, 1, 'Option<Vec<(' + plot + ',[u8;46])>>', plots(ids), h)
    return result.map(([p, row]) => [keyOf(p), row])
  }
  assert.equal(cap, 400000000)
  if (!legacy && mode === '--inspect') {
    const locate = (p) =>
      world(
        'WorldGrid.Locate',
        'Option<((i32,i32),(i32,i32),(u8,u8),u32)>',
        encode(plot, p),
        anchor,
      )
    for (const p of [
      [0, 0],
      [-1, 3],
      [3, -1],
      [-524288, -524288],
      [524287, 524287],
    ]) {
      const result = await locate(p)
      assert.deepEqual(result, [
        p,
        p.map((n) => Math.floor(n / 64)),
        p.map((n) => (n + 524288) % 64),
        scope(keyOf(p)),
      ])
    }
    for (const p of [
      [524288, 0],
      [0, -524289],
    ]) {
      assert.equal(await locate(p), null)
      assert.deepEqual(await read(5, 'Estate.Page', types.stock, encode(list, [p]), anchor), [null])
    }
    for (const [name, type] of [
      ['WorldSky.SkyAt', 'Option<(u32,u64,(i32,i32,u8),u64,u8,u32,u32,bool)>'],
      ['WorldClimate.RegionalWeather', 'Option<(u32,u32,(i16,u8,u16,u16,u16,i16,u8))>'],
    ]) {
      const lookup = (p) =>
        read(1, name, type, encode('((i32,i32),Option<u32>)', [p, null]), anchor)
      assert(await lookup(origins[0]))
      assert.equal(await lookup([0, 524288]), null)
    }
    // Simulate only. An invalid point must return the whole attached value
    // before the order can enter an asynchronous authorization request.
    const refused = async (role, name, type, args, value) => {
      const { headers, services } = lock[role]
      const body = headers[name] + encode(type, args)
      const reply = await ws.send('gear_calculateReplyForHandle', [
        owner,
        peers[role],
        body,
        50000000000,
        value,
        anchor,
      ])
      assert.equal(reply.code.Success, 'Manual')
      const slot = services.indexOf(name.split('.')[0]).toString(16).padStart(2, '0')
      assert.equal(reply.payload, body.slice(0, 30) + slot + '0000')
      assert.equal(BigInt(reply.value), BigInt(value))
    }
    const invalid = [524288, 0]
    const heightNow = await height(anchor)
    await refused(
      3,
      'Birth.Apply',
      '(u128,(i32,i32),Text,u32,u8,u32,u32,(u32,u32),Option<(u32,H256)>)',
      [999, invalid, 'Test', 24, 0, 1, heightNow + 100, [0, 1], null],
      unit,
    )
    await refused(
      4,
      'WorldExploration.Register',
      '(u128,u64,((i32,i32),u64),(u32,Vec<(i32,i32)>),(u64,u32,u16,u8,u32),(u32,u32))',
      [999, 1, [origins[0], 0], [1, [invalid]], [1, 1, 1, 1, heightNow + 100], [0, 1]],
      fee,
    )
    await refused(
      5,
      'Operations.Buy',
      '(u128,u64,Vec<(i32,i32)>,(u64,u32),u32,Vec<u8>,(u32,u32),(((i32,i32),u64),(u16,Vec<u8>),u128))',
      [999, 1, [invalid], [1, 1], heightNow + 100, [0], [0, 1], [[origins[0], 0], [0, []], 0]],
      unit,
    )
    assert.deepEqual(
      await read(
        6,
        'Conversation.Messages',
        'Vec<(u64,(i32,i32),u64,u64,u64,u32,u64,Text)>',
        encode('((i32,i32),u64)', [invalid, 0]),
        anchor,
      ),
      [],
    )
    console.log('Coordinate boundaries, value returns and weather verified')
  }
  console.log(
    'World',
    pin.root.origin,
    peers[4],
    anchor,
    'count',
    total,
    'pending',
    m[2].length,
    'hot',
    m.slice(3),
  )
  async function send(program, body, value, label) {
    assert(mode !== '--inspect')
    const gas = await ws.send('gear_calculateGasForHandle', [owner, program, body, value, true])
    console.log(label, 'simulation', gas)
    const limit = api.consts.gearGas.blockGasLimit.toNumber()
    assert(gas.min_limit > 0 && gas.min_limit <= limit)
    const budget = Math.min(limit, Math.max(40000000000, Math.ceil(gas.min_limit * 1.35)))
    const events = await submit(
      api.tx.gear.sendMessage(program, body, budget, value, true),
      signer,
      (h) => console.log(label, h),
    )
    for (const e of events.filter((e) => e.method === 'MessagesDispatched'))
      console.log(label, e.data[0].toString(), Object.values(e.data[1].toJSON()))
  }
  const call = (role, name, type, args, value = 0) =>
    send(peers[role], lock[role].headers[name] + encode(type, args), value, name)
  const genesis = centers
    .flatMap((k) => [-1048576, 0, 1048576].flatMap((d) => [k + d - 1, k + d, k + d + 1]))
    .sort((a, b) => a - b)
  if (mode === '--deploy' && m[2].length === 108) {
    console.log(await verifyOrigins({ read, encode }, anchor, !legacy))
    // Creation reserves one existential deposit from the parent for each child.
    // Only fund an empty, verified public test world once, before the first flush.
    const ed = api.consts.balances.existentialDeposit.toBigInt()
    assert.equal(ed, BigInt(unit))
    const { data } = await api.query.system.account(peers[4])
    if (data.free.toBigInt() === ed && data.frozen.toBigInt() === ed) {
      assert.equal(new Set(m[2].map(scope)).size, 4)
      for (const r of new Set(m[2].map(scope))) assert.equal(await target(r), null)
      await submit(api.tx.balances.transferKeepAlive(peers[4], 5n * ed), alice, (hash) =>
        console.log('Child deposits', hash),
      )
    }
  }
  if (mode === '--deploy' || mode === '--flush') {
    for (const r of new Set(m[2].map(scope))) {
      await call(4, 'Partitions.Flush', 'u32', r)
      const a = await target(r)
      assert(a, 'no registered storage actor')
      console.log('Region', r, a)
      assert(!(await state())[2].some((k) => scope(k) === r), 'pending commit')
    }
    const [, round] = await status()
    for (let t = m[5] + 1; t < round; t++) {
      await call(4, 'Partitions.Archive', 'u32', t)
      assert((await state())[5] >= t)
    }
  }
  const h = await at()
  const final = await state(h)
  console.log('Final', h, final[2].length, final.slice(3), await status(h))
  const replay = { h, centers, total, cap, rows: [], rounds: [] }
  const groups = Map.groupBy(genesis, scope)
  assert.equal(groups.size, 4)
  for (const [r, ids] of groups) {
    const actor = await target(r, h)
    if (!actor && mode === '--inspect' && final[2].some((k) => scope(k) === r)) continue
    const vm = await api.at(h)
    const installed = (await vm.query.gearProgram.programStorage(actor)).toJSON().active
    assert.equal(installed.codeId, codeId)
    const d = await childRead(actor, 3, '(H256,H256,u32,u32,u32,H256)', '', h)
    assert.deepEqual(d.slice(0, 3), [peers[4], pin.root.origin, r])
    const rows = await cells(actor, ids, h)
    assert.deepEqual(
      rows.map((row) => row[0]),
      ids,
    )
    replay.rows.push(...rows)
    if (mode === '--inspect') {
      const direct = await childRead(actor, 4, 'bool', encode('Vec<(u64,[u8;46])>', [rows[0]]), h)
      assert.equal(direct, false, 'direct writes must fail even for identical data')
    }
    const stocks = await read(5, 'Estate.Page', types.stock, plots(ids), h)
    for (const [i, [, row]] of rows.entries()) {
      const bytes = Buffer.from(row.slice(2), 'hex')
      assert.equal(bytes.subarray(0, 16).toString('hex'), '0'.repeat(32))
      if (total === 108 && !stocks[i][0])
        assert.deepEqual([...bytes.subarray(16, 18)], stocks[i].slice(2, 4))
    }
    console.log(
      'Verified',
      r,
      actor,
      d[3],
      (await vm.query.gearProgram.memoryPages.keys(actor)).length,
      'pages',
    )
  }
  console.log('Land', await read(5, 'Delivery.Allocation', '(u64,u64)', '', h))
  const vm = await api.at(h)
  for (const role of [4, 5])
    console.log(
      lock[role].pkg,
      (await vm.query.gearProgram.memoryPages.keys(peers[role])).length,
      'pages',
    )
  let prior = '0x' + '00'.repeat(32)
  for (let r = 1; r <= final[5]; r++) {
    const segment = 2 ** 31 + Math.floor((r - 1) / 128)
    const actor = await target(segment, h)
    assert.equal((await vm.query.gearProgram.programStorage(actor)).toJSON().active.codeId, codeId)
    const d = await childRead(actor, 3, '(H256,H256,u32,u32,u32,H256)', '', h)
    assert.deepEqual(d.slice(0, 3), [peers[4], pin.root.origin, segment])
    const [head, raw] = await childRead(actor, 5, 'Option<(H256,Bytes)>', encode('u32', r), h)
    assert(raw.startsWith('0x' + encode('(H256,u32)', [pin.root.origin, r])))
    const encoded = encode('(H256,u32,Bytes)', [prior, r, raw])
    assert.equal(
      head,
      '0x' + createHash('blake2s256').update(Buffer.from(encoded, 'hex')).digest('hex'),
    )
    const extra = '((u32,u32,u32),' + types.entries + ',H256,u32,u32,Option<H256>)'
    const snap = 'Option<(u32,u32,H256)>'
    const sample =
      '(' + [extra, 'u64', 'Option<[u8;48]>', types.movement, 'H256', snap, snap].join(',') + ')'
    const inner = (type) => type.slice(7, -1)
    const signed = 'Vec<(' + inner(types.terms) + ',' + inner(types.receipt) + ')>'
    const record = api.createType(
      '(H256,u32,' + inner(types.closed) + ',' + sample + ',' + signed + ')',
      Buffer.from(raw.slice(2), 'hex'),
    )
    assert.equal(record.toHex(), raw)
    const [
      ,
      ,
      [deadline, closed, , orders, draw],
      [activity, ms, sig, , motion, first, last],
      signedOrders,
    ] = record.toJSON()
    replay.rounds.push({ r, ms, sig, terrain: activity[5] })
    assert.equal(orders.length, signedOrders.length)
    assert.equal(deadline, activity[0][1])
    if (draw) {
      assert.equal(first[0], deadline)
      assert.equal(last[0], deadline + 2)
      assert(sig && ms > 0)
      const hash = (label, body) =>
        '0x' + createHash('blake2s256').update(label).update(Buffer.from(body, 'hex')).digest('hex')
      const seed = hash(
        'MAW/map/37',
        encode('(H256,u32,H256,H256,H256,[u8;48])', [
          pin.root.origin,
          r,
          motion,
          first[2],
          last[2],
          sig,
        ]),
      )
      assert.deepEqual(draw, [seed, last[1]])
      assert.equal(activity[5], hash('MAW/terrain/37', encode('(H256,H256)', [seed, activity[2]])))
    } else assert.deepEqual([sig, activity[5]], [null, null])
    console.log(
      'Timing',
      activity[0][0],
      deadline,
      closed,
      'pulse',
      sig ? Math.ceil((ms - 1692803367000) / 3000) + 3 : null,
    )
    prior = head
    console.log(
      'Archive',
      actor,
      r,
      (raw.length - 2) / 2,
      head,
      (await vm.query.gearProgram.memoryPages.keys(actor)).length,
      'pages',
    )
    const index = orders.findIndex(([, , nonce]) => nonce === 100 + r)
    if (index < 0) continue
    const payer = orders[index][1]
    const key = encode('(H256,u128)', [payer, 100 + r])
    const receipt = await settlement(key, h)
    assert(receipt)
    const order = await world('Settlement.Order', types.order, key, h)
    console.log('Round', r, receipt, 'order', JSON.stringify(order))
    assert.equal(order[2], receipt[4] + receipt[5])
    assert.deepEqual(signedOrders[index][1], receipt)
    if (!legacy) {
      const terms = await world(
        'Settlement.OrderTerms',
        types.terms.replace('Vec<u64>', list),
        key,
        h,
      )
      terms[4] = terms[4].map(keyOf)
      assert.deepEqual(signedOrders[index][0], terms)
    }
    assert.equal(order[3][1], closed)
    if (receipt[5]) {
      const refund = order[5].filter(([purpose]) => purpose === 2)
      assert.equal(refund.length, 1)
      assert.deepEqual(refund[0].slice(1, 4), [payer, receipt[5], 1])
      assert(refund[0][4])
    }
    if (!final[2].length && receipt[3].length) {
      for (const [area, ids] of Map.groupBy(receipt[3], scope)) {
        const readback = await cells(await target(area, h), ids, h)
        assert.deepEqual(
          readback.map((pair) => pair[0]),
          ids,
        )
        replay.rows.push(...readback)
        const stocks = await read(5, 'Estate.Page', types.stock, plots(ids), h)
        for (const [i, [k, row]] of readback.entries()) {
          const bytes = Buffer.from(row.slice(2), 'hex')
          assert.equal(bytes.readUInt32LE(12), r)
          assert(bytes.readUInt32LE(8) > order[1])
          const original = [
            k,
            Number(bytes.readBigUInt64LE()),
            bytes.readInt8(18),
            bytes.readUInt32LE(8),
            r,
            [bytes[16], bytes[17]],
          ]
          const digest = createHash('blake2s256')
            .update(Buffer.from(encode('(u64,u64,i8,u32,u32,[u32;2])', original), 'hex'))
            .digest('hex')
          assert.deepEqual(
            await read(
              5,
              'Delivery.Receipt',
              'Option<(H256,Option<H256>)>',
              encode(plot, point(k)),
              h,
            ),
            ['0x' + digest, null],
          )
          console.log('Reveal', original, stocks[i])
        }
      }
    }
  }
  assert.equal(prior, final[6])
  if (mode === '--inspect' && process.env.PARTITION_REPLAY === '1') {
    assert.deepEqual(final.slice(2, 5), [[], 0, 0])
    assert.equal(final[5] + 1, (await status(h))[1])
    assert.equal(new Set(replay.rows.map(([k]) => k)).size, total)
    const origin = await world('WorldAtlas.Origin', '(u16,u16,u32,H256,u32)', '', h)
    const pool = await world('GeographyView.Unallocated', '[u64;2]', '', h)
    console.log('Replay' + version, JSON.stringify({ ...replay, origin, pool }))
  }
  if (mode === '--replay') {
    const ids = [centers[0] + 1, centers[0] + 2]
    const snapshot = async (hash) =>
      Promise.all([
        read(5, 'Estate.Page', types.stock, plots(ids), hash),
        read(5, 'Estate.Totals', '(u64,u64,u64,[u64;2])', '', hash),
        read(5, 'Delivery.Allocation', '(u64,u64)', '', hash),
        state(hash),
        world('GeographyView.Unallocated', '[u64;2]', '', hash),
      ])
    const before = await snapshot(h)
    assert(before[0][0][0] && before[0][1])
    await call(4, 'Distribution.Deliver', list, ids.map(point))
    assert.deepEqual(await snapshot(await at()), before)
    console.log('Replay', JSON.stringify(before))
  }
  if (seam || mode === '--play' || mode === '--expire' || mode === '--walk') {
    assert.deepEqual(final.slice(2, 5), [[], 0, 0])
    const start = centers[seam ? 4 : 0] + 1
    const tokenOf = () => read(3, 'Residents.TokenOf', 'u64', owner.slice(2))
    if (!(await tokenOf()))
      await call(
        3,
        'Birth.Apply',
        '(u128,(i32,i32),Text,u32,u8,u32,u32,(u32,u32),Option<(u32,H256)>)',
        [1, point(start), seam ? '松岚' : '星野', 24, 0, 1, (await height(h)) + 100, [0, 1], null],
        unit,
      )
    const token = await tokenOf()
    assert(token > 0)
    const [who, epoch] = await read(
      3,
      'Residents.Controller',
      'Option<(H256,u64)>',
      encode('u64', token),
    )
    assert.equal(who, owner)
    const position = () =>
      world(
        'WorldMobility.Position',
        'Option<((i32,i32),u64,u32,Option<(H256,u128)>)>',
        encode('u64', token),
      )
    const [where, version] = await position()
    assert.deepEqual(where, point(start))
    const birth = await read(
      3,
      'Residents.Resident',
      'Option<(u64,(i32,i32),u32,u64,H256,Text,u32,u8)>',
      owner.slice(2),
    )
    assert.deepEqual(birth[1], where)
    if (mode === '--walk') {
      assert(total > 108)
      const route = [3, [21]]
      const [end, fare] = await world(
        'WorldMobility.QuoteRoute',
        'Option<((i32,i32),u128)>',
        encode('((i32,i32),(u16,Vec<u8>))', [point(start), route]),
      )
      assert.deepEqual(end, point(start + 3))
      assert(fare > 0)
      await call(
        4,
        'WorldMobility.Move',
        '(u128,u64,((i32,i32),u64),(u16,Vec<u8>),(u64,u32,u16,u8,u32),(u32,u32))',
        [
          4,
          token,
          [point(start), version],
          route,
          [epoch, 1, 1, 1, (await height(await at())) + 100],
          [0, 1],
        ],
        fare,
      )
      const after = await position()
      assert.deepEqual(after.slice(0, 2), [end, version + 1])
      const journey = await world(
        'WorldMobility.Journey',
        'Option<((H256,u128),H256,u32,((i32,i32),u64),(i32,i32),(u16,Vec<u8>),(u64,u32,u16,u8,u32),u128,u32)>',
        encode('(u64,u64)', [token, version + 1]),
      )
      assert.deepEqual(journey.slice(3, 5), [[where, version], end])
      console.log('Journey', after, fare)
      return
    }
    if (!seam) {
      const holding = async () => (await read(5, 'Estate.Page', types.stock, plots([start])))[0]
      if (!(await holding())[0]) {
        await call(
          5,
          'Operations.Buy',
          '(u128,u64,Vec<(i32,i32)>,(u64,u32),u32,Vec<u8>,(u32,u32),(((i32,i32),u64),(u16,Vec<u8>),u128))',
          [
            2,
            token,
            [point(start)],
            [epoch, 1],
            (await height(await at())) + 100,
            [0],
            [0, 1],
            [[point(start), version], [0, []], 0],
          ],
          unit,
        )
      }
      const title = await holding()
      assert.equal(title[0], token)
      const purchase = await read(
        5,
        'Operations.PurchaseResult',
        'Option<((bool,Option<(i32,i32)>,u64,u32),Vec<u8>)>',
        encode('(H256,u128)', [owner, 2]),
      )
      assert.deepEqual(purchase[0].slice(0, 2), [true, where])
      if (title[1] === 1 && title[2] > 0 && total === 108 && mode === '--play') {
        await call(
          5,
          'Operations.Harvest',
          '(u128,u64,(i32,i32),u8,u32,u32,u64,(u64,u32),u32,(u32,u32))',
          [
            3,
            token,
            point(start),
            0,
            title[2],
            1,
            1,
            [epoch, 1],
            (await height(await at())) + 100,
            [0, 1],
          ],
        )
        assert.equal((await holding())[2], title[2] - 1)
      }
    }
    const [now, t, deadline, known] = await status()
    const nonce = 100 + t
    const ids = mode === '--expire' ? [start + 1] : [start + 1, start + 2, start + 3]
    if (seam) {
      const z = Math.floor(start / 2 ** 20) - 2 ** 19
      ids.length = 1
      const step = (z < 0 ? 1 : -1) * 2 ** 20
      while (scope(ids.at(-1)) === scope(start) && ids.length < 19) ids.push(ids.at(-1) + step)
      ids.push(ids.at(-1) + step)
      assert.equal(new Set(ids.map(scope)).size, 2)
      console.log('Seam', ids, ids.map(scope))
    }
    if (!deadline) {
      assert.equal(known, seam ? 111 : 108)
      await call(
        4,
        'WorldExploration.Register',
        '(u128,u64,((i32,i32),u64),(u32,Vec<(i32,i32)>),(u64,u32,u16,u8,u32),(u32,u32))',
        [
          nonce,
          token,
          [point(start), version],
          [t, ids.map(point)],
          [epoch, 1, 1, 1, now + 100],
          [0, 1],
        ],
        fee * ids.length,
      )
    }
    const [, round, end] = await status()
    assert.equal(round, t)
    assert(end > 0)
    for (let i = 0; i < 180; i++) {
      const best = (await api.rpc.chain.getBlockHash()).toHex()
      const [n, r] = await status(best)
      if (r !== t) break
      if (n >= end + 8) {
        await call(4, 'Rounds.Expire', '(u128,u32)', [1000 + t, t])
        break
      }
      if (n >= end + 2 && mode !== '--expire') {
        const [, pulse] = await world('Rounds.Witness', types.witness, encode('u32', t), best)
        const sig = await signature(pulse).catch(() => null)
        if (!sig) {
          await wait(350)
          continue
        }
        await send(beacon.address, payload(api, peers[4], t, pulse, sig), 0, 'Quicknet')
        break
      }
      await wait(500)
    }
    const done = await at()
    const receipt = await settlement(encode('(H256,u128)', [owner, nonce]), done)
    const settled = await state(done)
    console.log('Settlement', done, receipt, settled)
    assert.deepEqual(settled.slice(2, 6), [[], 0, 0, t], 'Automatic flush or archive incomplete')
    console.log(
      'Order',
      JSON.stringify(
        await world('Settlement.Order', types.order, encode('(H256,u128)', [owner, nonce]), done),
      ),
    )
    assert.deepEqual(receipt[3], mode === '--expire' ? [] : ids)
    assert.equal(receipt[1], mode === '--expire' ? 3 : 2)
    assert.equal((await status(done))[3], known + receipt[3].length)
    assert.equal(receipt[5], mode === '--expire' ? fee : 0)
  }
})
