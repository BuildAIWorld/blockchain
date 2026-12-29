// ABI 42 public DEV exercise. Separate journals per world.
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { setTimeout as wait } from 'node:timers/promises'
import { u8aToHex } from '@polkadot/util'
import { blake2AsHex } from '@polkadot/util-crypto'
import { query } from '../dist/registry.js'
import { onDev, submit } from './chain.mjs'
import { artifacts, deployCheck, genesisPath, reader, soloPath, partitionCode } from './contract-release.mjs'
import { genesisSlots } from './foundation-deploy.mjs'
import { verifier40 as beacon, payload, verify } from './beacon.mjs'
import { signature } from './relay.mjs'
import { types, statusType } from './activity-evidence.mjs'
import base from './game-dev-v38-solo.json' with { type: 'json' }
import lock from './foundation-contracts-v42-positions.json' with { type: 'json' }
const version = 42
const sites = JSON.parse(process.env.WORLD_CENTERS ?? '[[0,0]]')
genesisSlots(sites)
const instance = process.env.WORLD_INSTANCE ?? '1'
const solo = process.argv[2] === '--inspect-solo'
const path = solo ? soloPath : genesisPath(sites, instance)
const codeId = partitionCode
const prefix = '0x474d011026025c6a68761e76'
// Normalize the live ABI into the canonical row order used by archive proofs.
const plot = '(i32,i32)'
const list = 'Vec<' + plot + '>'
const point = (k) => [(k % 1048576) - 524288, Math.floor(k / 1048576) - 524288]
const keyOf = (p) => {
  assert(p.length === 2 && p.every((n) => Number.isInteger(n) && n >= -524288 && n < 524288))
  return (p[1] + 524288) * 1048576 + p[0] + 524288
}
const scope = (k) => 1 + Math.floor(k / 2 ** 30) * 1024 + (Math.floor(k / 1024) % 1024)
const unit = 1e12
const fee = 1e10
const mode = solo ? '--inspect' : process.argv[2]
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
      '--compact',
      '--world-compact',
      '--seam-buy',
    ].includes(mode),
)

await onDev(async (ctx) => {
  const { api, ws, alice } = ctx
  const first = (await api.rpc.chain.getBlockHash(1)).toHex()
  assert.equal(first, base.block)
  const seam = mode === '--seam'
  const signer = seam || mode === '--seam-buy' ? ctx.aurora : alice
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
    await deployCheck(ctx, version, sites, instance)
  }
  const j = JSON.parse(readFileSync(path))
  assert(j.verified && j.first === first && j.pin.network === api.genesisHash.toHex())
  assert.equal(j.pin.abi, version)
  if (solo) {
    assert.equal(j.pin.control?.creator, base.root.charter.founder)
    assert.deepEqual(j.pin.centers, sites)
    assert.equal(j.pin.partitionCode, codeId)
  } else {
    assert(!j.pin.control && j.pin.root.charter.founder === u8aToHex(alice.publicKey))
  }
  assert.deepEqual(
    j.codes,
    lock.map((p) => p.codeId),
  )
  const { peers, pin } = j
  if (mode === '--deploy') {
    const ed = api.consts.balances.existentialDeposit.toBigInt()
    // Cover independent ledger actors without using player payments.
    const { data: geography } = await api.query.system.account(peers[4])
    if (geography.free.toBigInt() <= 2n * ed)
      await submit(api.tx.balances.transferKeepAlive(peers[4], 24n * ed), alice, (h) =>
        console.log('World history deposits', h),
      )
    const { data } = await api.query.system.account(peers[5])
    if (data.free.toBigInt() === ed && data.frozen.toBigInt() === ed)
      await submit(api.tx.balances.transferKeepAlive(peers[5], 16n * ed), alice, (h) =>
        console.log('Land vault deposits', h),
      )
  }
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
  const overlay = (ids, hash) =>
    read(5, 'Estate.Overlay', 'Vec<(Option<(u64,bool,u64,u64,u64,u8,u64,u64)>,Option<[u32;2]>)>', plots(ids), hash)
  const settlement = async (key, h) => {
    const receipt = await world(
      'Settlement.Receipt',
      'Option<(u8,u8,u32,(Vec<(i32,i32)>,Vec<u64>),u128,u128,u32)>',
      key,
      h,
    )
    if (receipt) {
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
  if (mode === '--inspect') {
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
    // Public callers cannot forge a checkpoint or impersonate Land.
    await refused(5, 'Delivery.Accept', '(u64,[u64;2])', [total + 1, [1, 1]], 0)
    await refused(4, 'Distribution.Facts', 'Vec<u64>', [centers[0]], 0)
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
  const backlog = (h) => read(5, 'Ledger.Backlog', '(u32,u32,u32,Vec<(u8,u64)>)', '', h)
  const routeOf = (scope, h) => read(5, 'Ledger.Route', 'Option<H256>', encode('(u8,u64)', scope), h)
  async function verifyVault(scope, key, hash, valueType, expected) {
    const position = scope[0] === 3
    const actor = position ? await world('Positions.Route','Option<H256>',encode('u64',key),hash) : await routeOf(scope, hash)
    assert(actor)
    const view = await api.at(hash)
    const installed = (await view.query.gearProgram.programStorage(actor)).toJSON().active
    assert.equal(installed.codeId, codeId)
    const bytes = Buffer.alloc(32)
    bytes[0] = scope[0]
    bytes.writeBigUInt64LE(BigInt(scope[1]), 1)
    bytes[9] = 1
    const tag = u8aToHex(bytes)
    const d = await childRead(actor, 3, '(H256,H256,u32,u32,u32,H256)', '', hash)
    assert.deepEqual(d.slice(0, 3), [peers[position ? 4 : 5], pin.root.origin, 1 << 24])
    assert.equal(d[5], tag)
    const ctx = { api, ws, owner, program: actor }
    const args = encode('(H256,H256,Vec<u64>)', [pin.root.origin, tag, [key]])
    const rows = await query(ctx, '0x474d011022b93e82d021854901000000' + args, hash, 'Option<Vec<(u64,u64,Bytes)>>', 0, 2)
    assert.equal(rows.length, 1)
    assert.equal(rows[0][0], key)
    assert(rows[0][1] > 0)
    const data = api.createType(valueType, rows[0][2])
    assert.equal(data.toHex(), rows[0][2])
    if (position) {
      assert.equal(data.toJSON().at(-1),rows[0][1])
      assert.deepEqual(data.toJSON().slice(0,-1),expected)
    } else assert.deepEqual(data.toJSON(), expected)
    const forged = encode('(H256,H256,Vec<(u64,u64,Bytes)>)', [pin.root.origin, tag, rows])
    assert.equal(await query(ctx, '0x474d011022b93e82d021854900000000' + forged, hash, 'bool', 0, 2), false)
    console.log('Vault', actor, scope, rows[0][1], d[3], (await view.query.gearProgram.memoryPages.keys(actor)).length, 'pages')
  }
  const positions = (hash) => world('Positions.Pending','(u32,Vec<u64>)','',hash)
  if (mode === '--flush') {
    for (let pending = await positions(); pending[0];) {
      await call(4,'Positions.Flush','u64',pending[1][0])
      const after = await positions()
      assert(after[0] < pending[0])
      pending = after
    }
    for (let pending = await backlog(); pending[0];) {
      await call(5, 'Ledger.Flush', '(u8,u64)', pending[3][0])
      const after = await backlog()
      assert(after[0] < pending[0])
      pending = after
    }
  }
  const genesis = centers
    .flatMap((k) => [-1048576, 0, 1048576].flatMap((d) => [k + d - 1, k + d, k + d + 1]))
    .sort((a, b) => a - b)
  if (mode === '--deploy' || mode === '--flush') {
    while ((await state())[2].length) {
      const pending = (await state())[2]
      const r = scope(pending[0])
      await call(4, 'Partitions.Flush', 'u32', r)
      const a = await target(r)
      assert(a, 'no registered storage actor')
      console.log('Region', r, a)
      assert((await state())[2].length < pending.length, 'pending commit')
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
  if (mode === '--inspect' && process.env.PARTITION_HISTORY === '1') {
    const snapshot = await api.at(h)
    const zero = '0x' + '00'.repeat(32)
    for (const role of [4, 5]) {
      const route = role === 4 ? 'WorldRecords.Route' : 'Records.Route'
      const visited = new Set()
      let totalRows = 0
      for (let group = 0; group < 256; group++) {
        let actor = await read(role, route, 'Option<H256>', encode('u8', group), h)
        while (actor && actor !== zero) {
          assert(!visited.has(actor))
          visited.add(actor)
          const info = (await snapshot.query.gearProgram.programStorage(actor)).toJSON()
          assert.equal(info.active.codeId, codeId)
          const d = await childRead(actor, 3, '(H256,H256,u32,u32,u32,H256)', '', h)
          assert.deepEqual(d.slice(0, 3), [peers[role], pin.root.origin, 2 ** 25 + group])
          const get = (id, type, args) =>
            query({ api, ws, owner, program: actor }, '0x474d0110ec5c0658a4f282af0' + id +
              '000000' + args, h, type, 0, 3)
          let head = d[5]
          let rows = 0
          for (let page = 0; page < 16; page++) {
            const meta = await get(3, 'Option<(u32,u32,H256)>', encode('u32', page))
            if (!meta) break
            const [count, bytes, digest] = meta
            assert(count > 0 && count <= 4096 && bytes <= 8388608)
            let size = 0
            for (let i = 0; i < count; i++) {
              const [key, value] = await get(1, 'Option<(Bytes,Bytes)>', encode('(u32,u32)', [page, i]))
              assert.equal(createHash('blake2s256').update(Buffer.from(key.slice(2), 'hex')).digest()[0], group)
              const found = await get(2, 'Option<(Option<Bytes>,H256)>', encode('(H256,Bytes)', [d[1], key]))
              assert.deepEqual(found, [value, d[5]])
              if (role === 5 && key.startsWith('0x00')) {
                const terms = '(u32,u32,u64,u128,Vec<u64>,u32,u32,H256,Bytes)'
                const payment = '(u8,H256,u128,u32,Option<(H256,u32)>)'
                const order = '(' + terms + ',H256,u32,u128,Option<(H256,u32)>,u128,Vec<' + payment + '>,Option<Null>)'
                const purchase = '(u64,((u64,u64),(u16,Bytes),u128),Option<((bool,u64,u64,u32),Bytes)>)'
                const record = api.createType(
                  '((u8,u8,u32,Vec<u64>,u128,u128,u32),Option<' + order + '>,Option<' +
                    purchase + '>,Option<(H256,u64,u32)>)',
                  value,
                )
                assert.equal(record.toHex(), value)
                const [receipt, funds, sale] = record.toJSON()
                if (sale) {
                  const [decision, result] = sale[2]
                  assert.equal(result.length, 2 + funds[0][4].length * 2)
                  const won = funds[0][4].filter((_, j) => result.slice(2 + 2 * j, 4 + 2 * j) === '00')
                  assert.deepEqual(receipt[3], won)
                  const fare = decision[0] ? BigInt(sale[1][2]) : 0n
                  assert.equal(BigInt(receipt[4]), BigInt(won.length) * BigInt(funds[0][3]) + fare)
                  assert.equal(BigInt(receipt[4]) + BigInt(receipt[5]), BigInt(funds[3]))
                  console.log('Archived purchase', funds[0][2], funds[3], decision, result)
                }
              }
              size += (key.length + value.length - 4) / 2 + 8
              const body = encode('(H256,u32,H256,u32,u32,Bytes,Bytes)', [
                d[1], d[2], head, page, i, key, value,
              ])
              head = '0x' + createHash('blake2s256').update('MAW/history/1')
                .update(Buffer.from(body, 'hex')).digest('hex')
            }
            assert.equal(size, bytes)
            assert.equal(head, digest)
            rows += count
          }
          assert.equal(rows, d[3])
          totalRows += rows
          actor = d[5]
        }
      }
      console.log('Verified history', role, visited.size, totalRows)
    }
  }
  const replay = { h, centers, total, cap, rows: [], rounds: [] }
  const groups = Map.groupBy(genesis, scope)
  assert.deepEqual(origins, sites)
  const initialCount = centers.length * 9
  const [price, census] = await read(3, 'Residents.BirthRules', '(u128,Vec<u64>)', '', h)
  assert.equal(census.length, centers.length)
  const eligible = new Set()
  const timber = new Set()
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
    const overrides = await overlay(ids, h)
    for (const [i, [, row]] of rows.entries()) {
      const bytes = Buffer.from(row.slice(2), 'hex')
      assert.equal(bytes.subarray(0, 16).toString('hex'), '0'.repeat(32))
      if (bytes[16]) timber.add(rows[i][0])
      if ([1, 2].includes(bytes.readInt8(18))) eligible.add(rows[i][0])
      const [title, balance] = overrides[i]
      assert.deepEqual(stocks[i], [
        title?.[0] ?? 0, title?.[2] ?? 0,
        ...(balance ?? [...bytes.subarray(16, 18)]), title?.[1] ?? false,
      ])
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
  console.log('Birth', price, census, eligible.size)
  if (!eligible.size && total === initialCount) {
    console.warn('NO_BIRTH_SITE: deploy a separate world with a fresh instance number')
    assert(mode === '--inspect', 'No eligible birth site in this instance')
  }
  const east = centers
    .flatMap((k) => [k + 1, k + 1 - 1048576, k + 1 + 1048576, k])
    .filter((k) => eligible.has(k) && point(k)[0] <= 524283)
    .sort((a, b) => Number(timber.has(b)) - Number(timber.has(a)))
  const edge = (k) => centers.includes(k) ? k + 1 : k
  console.log('East birth candidates', JSON.stringify(east.map((k) => [point(k), timber.has(k)])))
  const allocation = await read(5, 'Delivery.Allocation', '(u64,u64)', '', h)
  const queue = await backlog(h)
  console.log('Land', allocation, 'backlog', queue)
  assert.equal(queue[2], 0)
  if (mode === '--replay' || process.env.PARTITION_REPLAY === '1') {
    assert.deepEqual(queue, [0, 0, 0, []])
    assert.deepEqual(await positions(h),[0,[]])
    for (const token of [1,2]) {
      const arg = encode('u64', token)
      const pos = await world('WorldMobility.Position','Option<((i32,i32),u64,u32,Option<(H256,u128)>)>',arg,h)
      if (!pos) continue
      const [at,rev,updated,key] = pos
      const zone = at.map(x=>Math.floor(x/64))
      const district = await world('Neighborhood.District','(u64,u64,Vec<(u64,(i32,i32),u64,u32,Text,u32,u8)>)',
        encode('(i32,i32,u64)',[...zone,0]),h)
      const person = district[2].find(p=>p[0]===token)
      assert.deepEqual(person.slice(1,4),[at,rev,updated])
      const last = (await world('Rounds.Status',statusType.replaceAll('Vec<u64>',list),arg,h))[6]
      if (last) last[1] = last[1].map(keyOf)
      await verifyVault([3,Math.floor((token-1)/524288)],token,h,
        '(u64,u32,u64,Option<(H256,u128)>,(Text,u32,u8),Option<(u32,Vec<u64>,u128)>,u64)',
        [keyOf(at),updated,rev,key,person.slice(4),last])
    }
    if (allocation[1]) {
      const k = east[0]
      const [[title, ground]] = await overlay([k], h)
      const [who, prepared, revision, jurisdiction, user, restrictions, fixture, order] = title
      await verifyVault([1, scope(k)], k, h,
        '(Option<(u64,(u64,u64,u64,u8,u64,u64),bool)>,Option<[u32;2]>)',
        [[who,[revision,jurisdiction,user,restrictions,fixture,order],prepared], ground])
      if (ground) {
        const [, wood, ore] = await read(5, 'Estate.Inventory', '(u64,u64,u64)', encode('u64', who), h)
        await verifyVault([2, Math.floor((who - 1) / 1048576)], who, h, '([u64;2],u64)', [[wood, ore], await read(5,'Trade.LatestOrder','u64',encode('u64',who),h)])
      }
    }
  }
  if (!final[2].length) {
    const totals = await read(5, 'Estate.Totals', '(u64,u64,u64,[u64;2])', '', h)
    const pool = await world('GeographyView.Unallocated', '[u64;2]', '', h)
    const supply = await read(5, 'Estate.Supply', 'Vec<(u8,u64,u64,u64,u64,u64,u64,u64)>', '', h)
    assert.equal(totals[0], total)
    assert.equal(supply.length, 2)
    for (const [i, amount, unissued, ...allocated] of supply) {
      assert.equal(unissued, pool[i])
      assert.equal(amount, cap * (i ? 8 : 16))
      assert.equal(totals[3][i], amount - unissued)
      assert.equal(allocated.reduce((a, b) => a + b, 0), totals[3][i])
    }
    console.log('Resource conservation', JSON.stringify(supply))
  }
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
    let receipt = await settlement(key, h)
    let order = await world('Settlement.Order', types.order, key, h)
    let cold
    if (!receipt) {
      assert.equal(order, null)
      const bytes = await world('WorldRecords.Lookup', 'Option<Bytes>', key + '00', h)
      assert(bytes)
      const trip = 'Option<((u64,u64),u64,(u16,Vec<u8>),u64,u128,u32,u64,u16,u8)>'
      const shape = '(' + inner(types.receipt) + ',Option<(' + inner(types.terms) + ',' +
        inner(types.order).slice(1,-1) + ',' + trip + ')>)'
      const row = api.createType(shape, Buffer.from(bytes.slice(2),'hex'))
      assert.equal(row.toHex(), bytes)
      const [result, details] = row.toJSON()
      receipt = result
      cold = details[0]
      order = details.slice(1, -1)
    }
    assert(receipt && order)
    console.log('Round', r, receipt, 'order', JSON.stringify(order))
    assert.equal(order[2], receipt[4] + receipt[5])
    assert.deepEqual(signedOrders[index][1], receipt)
    if (cold) assert.deepEqual(signedOrders[index][0], cold)
    else {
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
    const origin = await world('WorldAtlas.Origin', '(u16,u16)', '', h)
    const zero = '0x' + '00'.repeat(32)
    const arg = encode('u32', 0)
    const [n, digest, first, last] = await world('Rounds.Inputs', types.inputs, arg, h)
    const [ms, pulse, sig] = await world('Rounds.Witness', types.witness, arg, h)
    const summary = await world('WorldActivity.Summary', types.summary, arg, h)
    assert.deepEqual(
      [n, digest, first[0], last[0], pulse],
      [0, zero, summary[2], summary[2] + 2, Math.ceil((ms - 1692803367000) / 3000) + 3],
    )
    assert.deepEqual(summary.slice(3, 8), [0, 0, zero, 0, 0])
    const hash = (label, bytes) =>
      '0x' + createHash('blake2s256').update(label).update(Buffer.from(bytes, 'hex')).digest('hex')
    const seed = hash(
      'MAW/map/37',
      encode('(H256,u32,H256,H256,H256,[u8;48])', [zero, 0, zero, first[2], last[2], sig]),
    )
    const terrain = hash('MAW/terrain/37', encode('(H256,H256)', [seed, zero]))
    assert.equal(terrain, summary[8])
    replay.rounds.unshift({ r: 0, ms, sig, terrain, first, last })
    const pool = await world('GeographyView.Unallocated', '[u64;2]', '', h)
    console.log('Replay' + version, JSON.stringify({ ...replay, origin, pool }))
  }
  if (mode === '--seam-buy') {
    const token = await read(3, 'Residents.TokenOf', 'u64', owner.slice(2), h)
    assert(token > 0)
    const arg = encode('u64',token)
    const [wallet,epoch] = await read(3,'Residents.Controller','Option<(H256,u64)>',arg,h)
    assert.equal(wallet,owner)
    const position = (hash) => world('WorldMobility.Position','Option<((i32,i32),u64,u32,Option<(H256,u128)>)>',arg,hash)
    const [where, revision] = await position(h)
    const [, requested] = (await world('Rounds.Status',statusType.replaceAll('Vec<u64>',list),arg,h))[6]
    const ids = requested.map(keyOf)
    const cross = ids.findIndex(id => scope(id) !== scope(ids[0]))
    assert(cross > 0)
    const targets = ids.slice(cross-1, cross+1)
    const path = ids.slice(0, cross+1)
    let last = keyOf(where)
    const steps = Array(Math.ceil(path.length / 4)).fill(0)
    for (const [i,id] of path.entries()) {
      const direction = [-1,1,-1048576,1048576].indexOf(id-last)
      assert(direction >= 0)
      steps[i>>2] |= direction << (2*(i%4))
      last = id
    }
    const route = [path.length,steps]
    const [end,fare] = await world('WorldMobility.QuoteRoute','Option<((i32,i32),u128)>',
      encode('((i32,i32),(u16,Vec<u8>))',[where,route]),h)
    assert.deepEqual(end,point(last))
    const before = await read(5,'Estate.Page',types.stock,plots(targets),h)
    assert(before.every(row=>row[0]===0))
    const now = await height(h)
    let mask = 0
    for (const [i,id] of targets.entries()) {
      const [[,raw]] = await cells(await target(scope(id),h),[id],h)
      const bytes = Buffer.from(raw.slice(2),'hex')
      assert.equal(Number(bytes.readBigUInt64LE()),token)
      const deadline = bytes.readUInt32LE(8)
      assert(deadline <= now || deadline > now+8, 'retry after the priority transition')
      if (deadline > now) mask |= 1<<i
    }
    const type = '(u128,u64,Vec<(i32,i32)>,(u64,u32),u32,Vec<u8>,(u32,u32),(((i32,i32),u64),(u16,Vec<u8>),u128))'
    const args = [27,token,targets.map(point),[epoch,1],now+100,[mask],[0,1],[[where,revision],route,fare]]
    const attached = unit*2+fare
    await call(5,'Operations.Buy',type,args,attached)
    const done = await at()
    const result = await read(5,'Operations.PurchaseResult','Option<((bool,Option<(i32,i32)>,u64,u32),Vec<u8>)>',encode('(H256,u128)',[owner,27]),done)
    assert.deepEqual(result[0].slice(0,3),[true,end,revision+1])
    assert.deepEqual(typeof result[1] === 'string' ? [...Buffer.from(result[1].slice(2), 'hex')] : result[1], [0,0])
    const after = await read(5,'Estate.Page',types.stock,plots(targets),done)
    assert.deepEqual(after,before.map(row=>[token,1,...row.slice(2)]))
    assert.deepEqual((await position(done)).slice(0,2),[end,revision+1])
    assert.deepEqual(await backlog(done),[0,0,0,[]])
    const rights = await overlay(targets,done)
    for (const [i,id] of targets.entries()) {
      const [[who,prepared,rev,jurisdiction,user,restrictions,fixture,order],ground] = rights[i]
      await verifyVault([1,scope(id)],id,done,
        '(Option<(u64,(u64,u64,u64,u8,u64,u64),bool)>,Option<[u32;2]>)',
        [[who,[rev,jurisdiction,user,restrictions,fixture,order],prepared],ground])
    }
    const reply = await ws.send('gear_calculateReplyForHandle',[owner,peers[5],
      lock[5].headers['Operations.Buy'] + encode(type,args),200000000000,attached,done])
    assert.equal(reply.code.Success,'Manual')
    assert.equal(BigInt(reply.value),BigInt(attached))
    console.log('Seam purchase',done,JSON.stringify({token,where,end,targets:targets.map(point),fare,mask,result,after}))
  }
  if (mode === '--world-compact') {
    const pending = (hash) => world('WorldRecords.Pending','(u32,u32,u64,Vec<(H256,u128)>,Vec<H256>)','',hash)
    const [count, visits, released, keys, sources] = await pending(h)
    assert(count + visits > 0)
    const type = '((H256,u128),Option<H256>)'
    const lookup = (row,hash) => world('WorldRecords.Lookup','Option<Bytes>',encode(type,row),hash)
    const movements = async (hash) => {
      const result = [await world('Settlement.Money','(u128,u128,u128,u128,u128,u128,u128)','',hash)]
      for (const token of [1,2]) {
        const p = await world('WorldMobility.Position',
          'Option<((i32,i32),u64,u32,Option<(H256,u128)>)>',encode('u64', token),hash)
        if (!p) continue
        result.push(p)
        for (let i=1; i<=p[1]; i++) {
          const j = await world('WorldMobility.Journey',
            'Option<((H256,u128),H256,u32,((i32,i32),u64),(i32,i32),(u16,Vec<u8>),(u64,u32,u16,u8,u32),u128,u32)>',
            encode('(u64,u64)',[token,i]),hash)
          assert(j)
          result.push(j)
        }
      }
      return result
    }
    const before = await movements(h)
    for (const row of [...keys.map(k=>[k,null]), ...sources.map(id=>[[owner,0],id])]) {
      const raw = await lookup(row,h)
      assert(raw)
      await call(4,'WorldRecords.Compact',type,row)
      const block = await at()
      assert.equal(await lookup(row,block),raw)
      const [k,id] = row
      const key = id ? encode('(u8,H256)', [1,id]) : encode('(u8,(H256,u128))',[0,k])
      const group = createHash('blake2s256').update(Buffer.from(key,'hex')).digest()[0]
      const actor = await world('WorldRecords.Route','Option<H256>',encode('u8',group),block)
      assert(actor)
      const data = await query({api,ws,owner,program:actor}, '0x474d0110ec5c0658a4f282af02000000' +
        encode('(H256,Bytes)', [pin.root.origin, '0x' + key]), block, 'Option<(Option<Bytes>,H256)>', 0, 3)
      assert.equal(data[0],raw)
      console.log('World archived',actor,(raw.length-2)/2)
    }
    const after = await at()
    assert.deepEqual(await pending(after), [0,0,released+count+visits,[],[]])
    assert.deepEqual(await movements(after),before)
    console.log('World recovered', after, count, visits, JSON.stringify(before))
  }
  if (mode === '--compact') {
    const pending = (hash) => read(5, 'Records.Pending', '(u32,u32,u64,Vec<(H256,u128)>,Vec<u64>)', '', hash)
    const [count, events, released, keys, serials] = await pending(h)
    assert(count > 0 || events > 0)
    const balances = (hash) => read(5, 'Settlement.Money', '(u128,u128,u128,u128,u128,u128,u128)', '', hash)
    const before = await balances(h)
    const snapshot = (args, hash) => read(5, 'Records.Lookup', 'Option<Bytes>', encode('((H256,u128),u64)', args), hash)
    const rows = [...keys.map((k) => [k, 0]), ...serials.map((s) => [[owner, 0], s])]
    for (const row of rows) {
      const raw = await snapshot(row, h)
      assert(raw)
      await call(5, 'Records.Compact', '((H256,u128),u64)', row)
      const block = await at()
      assert.equal(await snapshot(row, block), raw)
      const [k, serial] = row
      const id = serial ? encode('(u8,u64)', [1, serial]) : encode('(u8,(H256,u128))', [0, k])
      const digest = createHash('blake2s256').update(Buffer.from(id, 'hex')).digest()
      const actor = await read(5, 'Records.Route', 'Option<H256>', encode('u8', digest[0]), block)
      assert(actor)
      const d = await childRead(actor, 3, '(H256,H256,u32,u32,u32,H256)', '', block)
      assert.deepEqual(d.slice(0, 3), [peers[5],pin.root.origin,2 ** 25 + digest[0]])
      const data = await query({api,ws,owner,program:actor}, '0x474d0110ec5c0658a4f282af02000000' +
        encode('(H256,Bytes)', [pin.root.origin, '0x' + id]), block, 'Option<(Option<Bytes>,H256)>', 0, 3)
      assert.equal(data[0], raw)
      console.log('Archived', row, actor, (raw.length - 2) / 2)
    }
    const after = await at()
    assert.deepEqual(await balances(after), before)
    assert.deepEqual(await pending(after), [0,0,released + count,[],[]])
    // Repeat an already paid nonce in simulation. Admission must return the whole payment.
    const token = await read(3, 'Residents.TokenOf', 'u64', owner.slice(2))
    const [pos, rev] = await world('WorldMobility.Position',
      'Option<((i32,i32),u64,u32,Option<(H256,u128)>)>', encode('u64', token), after)
    const body = lock[5].headers['Operations.Buy'] + encode(
      '(u128,u64,Vec<(i32,i32)>,(u64,u32),u32,Vec<u8>,(u32,u32),(((i32,i32),u64),(u16,Vec<u8>),u128))',
      [2, token, [pos], [1,1], (await height(after)) + 100, [0], [0,1], [[pos,rev],[0,[]],0]],
    )
    const response = await ws.send('gear_calculateReplyForHandle',[owner,peers[5],body,200000000000,unit,after])
    assert.equal(response.code.Success, 'Manual')
    assert.equal(response.payload, body.slice(0,30) + '040000')
    assert.equal(BigInt(response.value), BigInt(unit))
    console.log('Archived nonce rejected', after, count, events, before)
  }
  if (mode === '--replay') {
    const ids = [east[0], edge(east[0]) + 1]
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
    const start = seam
      ? east.find((k) => point(edge(k))[0] !== point(edge(east[0]))[0] && Math.abs(point(k)[1]) <= 17 && !genesis.includes(edge(k) + 1))
      : east[0]
    assert(start !== undefined, 'DEV exercise needs an eligible center or east-facing edge')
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
    let [where, version] = await position()
    const boundary = edge(start)
    assert([start, boundary].includes(keyOf(where)))
    const birth = await read(
      3,
      'Residents.Resident',
      'Option<(u64,(i32,i32),u32,u64,H256,Text,u32,u8)>',
      owner.slice(2),
    )
    assert.deepEqual(birth[1], point(start))
    if (mode === '--walk') {
      assert.deepEqual(where, point(boundary))
      assert(total > initialCount)
      const route = [3, [21]]
      const [end, fare] = await world(
        'WorldMobility.QuoteRoute',
        'Option<((i32,i32),u128)>',
        encode('((i32,i32),(u16,Vec<u8>))', [where, route]),
      )
      assert.deepEqual(end, point(boundary + 3))
      assert(fare > 0)
      await call(
        4,
        'WorldMobility.Move',
        '(u128,u64,((i32,i32),u64),(u16,Vec<u8>),(u64,u32,u16,u8,u32),(u32,u32))',
        [
          4,
          token,
          [where, version],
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
      const rights = await read(5, 'Estate.Title', 'Option<(i8,u8,u64,u64,u64,u8,u64,u64,u64)>', encode(plot, point(start)))
      assert.deepEqual(rights.slice(1, 3), [2, token])
      assert.equal(rights[6], title[1])
      const purchase = await read(
        5,
        'Operations.PurchaseResult',
        'Option<((bool,Option<(i32,i32)>,u64,u32),Vec<u8>)>',
        encode('(H256,u128)', [owner, 2]),
      )
      assert.deepEqual(purchase[0].slice(0, 2), [true, point(start)])
      if (title[1] === 1 && title[2] > 0 && total === initialCount && mode === '--play') {
        const inventory = () => read(5, 'Estate.Inventory', '(u64,u64,u64)', encode('u64', token))
        const [harvests, wood, ore] = await inventory()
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
        assert.deepEqual(await inventory(), [harvests + 1, wood + 1, ore])
      }
    }
    if (keyOf(where) !== boundary) {
      const route = [1, [1]]
      const [end, fare] = await world(
        'WorldMobility.QuoteRoute',
        'Option<((i32,i32),u128)>',
        encode('((i32,i32),(u16,Vec<u8>))', [where, route]),
      )
      assert.deepEqual(end, point(boundary))
      await call(
        4, 'WorldMobility.Move',
        '(u128,u64,((i32,i32),u64),(u16,Vec<u8>),(u64,u32,u16,u8,u32),(u32,u32))',
        [5, token, [where, version], route, [epoch, 1, 1, 1, (await height(await at())) + 100], [0, 1]],
        fare,
      )
      const after = await position()
      assert.deepEqual(after.slice(0, 2), [end, version + 1])
      where = after[0]
      version = after[1]
      console.log('Arrival at boundary', where, version, fare)
    }
    const [now, t, deadline, known] = await status()
    const nonce = 100 + t
    const ids = mode === '--expire' ? [boundary + 1] : [boundary + 1, boundary + 2, boundary + 3]
    if (seam) {
      const z = Math.floor(start / 2 ** 20) - 2 ** 19
      ids.length = 1
      const step = (z < 0 ? 1 : -1) * 2 ** 20
      while (scope(ids.at(-1)) === scope(boundary) && ids.length < 19) ids.push(ids.at(-1) + step)
      ids.push(ids.at(-1) + step)
      assert.equal(new Set(ids.map(scope)).size, 2)
      console.log('Seam', ids, ids.map(scope))
    }
    if (!deadline) {
      assert.equal(known, seam ? initialCount + 3 : initialCount)
      await call(
        4,
        'WorldExploration.Register',
        '(u128,u64,((i32,i32),u64),(u32,Vec<(i32,i32)>),(u64,u32,u16,u8,u32),(u32,u32))',
        [
          nonce,
          token,
          [where, version],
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
