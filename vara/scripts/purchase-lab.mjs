// BC-0615. Never load a release journal, a user wallet or an application binding.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync, realpathSync, writeFileSync, renameSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { setTimeout as wait } from 'node:timers/promises'
import { hexToU8a, u8aToHex } from '@polkadot/util'
import { blake2AsHex } from '@polkadot/util-crypto'
import { worldId, encodeRoute } from '@myaiworld/protocol'
import { onDev, submit } from './chain.mjs'

const [, , path, step, option] = process.argv
const replay = option === '--recheck'
assert(option === undefined || (replay && step === 'measure'))
assert(['deploy', 'stock', 'measure', 'buy', 'audit', 'govern'].includes(step))
const dir = realpathSync(path)
assert(
  dir.startsWith(realpathSync('.local') + '/purchase-') &&
    !dir.slice(realpathSync('.local').length + 1).includes('/'),
)
const readJson = (file) => JSON.parse(readFileSync(dir + '/' + file, 'utf8'))
assert.equal(readFileSync(dir + '/base', 'utf8'), '956bf28a3e0c69c888de49eabadff3c409bdb2f2')
const codes = readJson('verified.json')
const catalog = readJson('scripts/foundation-contracts.json')
const first = '0xc2039e412c481d21aff4b5108b8e336d9431035d9a68d38ba777fbcaa7d89f6f'
const id = (pair) => u8aToHex(pair.publicKey)
const unit = 1e12
const cell = (i) => worldId(512 + i, 0)
const builds = new Map(
  codes.map((codeId, role) => {
    const code = readFileSync(dir + '/' + role + '.wasm')
    assert.equal(blake2AsHex(code), codeId)
    return [role, { ...catalog[role], role, codeId, code, bytes: code.length }]
  }),
)
assert.equal(builds.size, 11)
for (const role of [4, 5, 7]) assert.notEqual(codes[role], catalog[role].codeId)
const maximum = existsSync(dir + '/maximum.json') ? readJson('maximum.json') : 1024
assert([1024, 4096].includes(maximum))
const supply = Math.max(2048, maximum)
const deploySource = dir + '/scripts/foundation-deploy.mjs'
async function deployment() {
  if (maximum === 1024) return import(pathToFileURL(deploySource))
  // Keep the same eleven-program integrity checks. Group only the upload extrinsics.
  const source = readFileSync(deploySource, 'utf8')
  const marker = 'for (const upload of uploads) {'
  assert.equal(source.split(marker).length, 2)
  const bulk = source.replace(
    marker,
    `if (persistent) {
    while(uploads.length){
      const group=uploads.splice(0,3)
      // World seed changes the initialization cost after the dry run.
      for(const u of group) u[3]=Math.ceil(u[3]*1.6)
      const gas=group.reduce((n,u)=>n+u[3],0)
      assert(gas<=api.consts.gearGas.blockGasLimit.toNumber())
      const calls=group.map(([address,code,init,allocation])=>
        api.tx.gear.uploadProgram(u8aToHex(code),u8aToHex(salt),init,allocation,0,true))
      await batch('candidate-uploads',...calls)
    }
  }
  ${marker}`,
  )
  const file = dir + '/scripts/batch-lab.mjs'
  writeFileSync(file, bulk)
  return import(pathToFileURL(file))
}
const { reader } = await import(pathToFileURL(dir + '/scripts/contract-release.mjs'))
const journal = dir + '/run.json'
if (!existsSync(journal)) {
  assert.equal(step, 'deploy')
  writeFileSync(
    journal,
    JSON.stringify({ first, codes, nonce: u8aToHex(randomBytes(32)), tx: [] }),
    { flag: 'wx', mode: 0o600 },
  )
}
const run = readJson('run.json')
assert.deepEqual([run.first, run.codes], [first, codes])
const historical = replay ? run.range?.[0]?.hash : undefined
if (replay) assert(maximum === 4096 && /^0x[0-9a-f]{64}$/.test(historical))
function save() {
  if (replay) return
  writeFileSync(journal + '.tmp', JSON.stringify(run, null, 2), { mode: 0o600 })
  renameSync(journal + '.tmp', journal)
}
await onDev(async (ctx) => {
  const { api, ws, keyring, alice, operator, solara, aurora } = ctx
  assert.equal((await api.rpc.chain.getBlockHash(1)).toHex(), first)
  const max = api.consts.gearGas.blockGasLimit.toNumber()
  const pair = keyring.addFromUri(
    '//WorldDev//PurchaseBench//' + (run.signerNonce ?? run.nonce).slice(2),
  )
  const owner = id(pair)
  if (step === 'deploy' && !run.peers) {
    const { deploy } = await deployment()
    if (!run.funded) {
      if ((await api.query.system.account(pair.publicKey)).data.free.isZero()) {
        await submit(api.tx.balances.transferKeepAlive(owner, 6000 * unit), alice)
      }
      run.funded = true
      save()
    }
    const session = await deploy({ ...ctx, alice: pair }, builds, {
      charter: [owner, [id(operator), id(solara)]],
      persistent: { nonce: run.nonce, project: id(aurora) },
    })
    run.salt = u8aToHex(session.salt)
    run.peers = codes.map((_, i) => session.address(i))
    save()
  }
  assert(run.peers)
  const peers = run.peers
  for (const [role, code] of codes.entries()) {
    assert.equal(
      peers[role],
      blake2AsHex(
        Buffer.concat([Buffer.from('program_from_user'), hexToU8a(code), hexToU8a(run.salt)]),
      ),
    )
    assert.equal(
      (await api.query.gearProgram.programStorage(peers[role])).toJSON()?.active?.codeId,
      code,
    )
  }
  const client = reader({ ...ctx, alice: pair }, peers)
  const { height, encode, usage } = client
  const at = replay ? async () => historical : client.at
  const read = (role, key, type, args, hash = historical) =>
    client.read(role, key, type, args, hash)
  const limits = await usage(historical)
  assert.deepEqual(limits[0], [20, 64, 8, maximum])
  console.log('Verified candidate', peers[0], await height(await at()), limits[1][4], max)
  if (step === 'deploy') return
  const call = (role, method, type, args, value = 0) => ({
    role,
    method,
    payload: catalog[role].headers[method] + encode(type, args),
    value,
  })
  const estimate = async ({ role, payload, value }, hash) => {
    const gas = await ws.send('gear_calculateGasForHandle', [
      owner,
      peers[role],
      payload,
      value,
      true,
      hash,
    ])
    assert(Number.isSafeInteger(gas.min_limit) && gas.min_limit > 0)
    if (gas.min_limit > max) throw Error('Gas exceeds block limit')
    if (gas.waited) throw Error('Incomplete simulation (waited), minimum ' + gas.min_limit)
    return { min: gas.min_limit, burn: gas.burned }
  }
  async function send(c) {
    assert(!replay)
    const gas = await estimate(c, await at())
    let hash
    const budget = Math.min(max, Math.ceil(gas.min * 1.25))
    const events = await submit(
      api.tx.gear.sendMessage(peers[c.role], c.payload, budget, c.value, true),
      pair,
      (h) => {
        hash = h
      },
    )
    assert(events.some((e) => e.method === 'MessageQueued' && e.data[2].toHex() === peers[c.role]))
    const row = { action: c.method, hash, height: await height(hash), ...gas, budget }
    run.tx.push(row)
    save()
    const view = await api.at(hash)
    const all = (await view.query.system.events()).map((item) => item.event)
    const bank = String(await view.query.gearBank.bankAddress())
    const fees = all.filter((e) => e.method === 'TransactionFeePaid')
    const deposits = all.filter((e) => e.section === 'balances' && e.method === 'Deposit')
    const payee = deposits.find((e) => fees.some((f) => f.data[1].eq(e.data[1])))?.data[0]
    if (payee) {
      const charged = all
        .filter(
          (e) =>
            e.section === 'balances' &&
            e.method === 'Transfer' &&
            String(e.data[0]) === bank &&
            e.data[1].eq(payee),
        )
        .reduce((sum, e) => sum + e.data[2].toBigInt(), 0n)
      row.blockGas = Number(
        charged / BigInt(api.consts.gearBank.gasMultiplier.toJSON().valuePerGas),
      )
    }
    row.messages = all
      .filter((e) => e.method === 'MessagesDispatched')
      .reduce((n, e) => n + e.data[0].toNumber(), 0)
    save()
    console.log('Final', c.method, row.height, gas)
    return row
  }
  if (step === 'govern') {
    assert(run.partial && run.replayed && maximum === 1024)
    run.changes ??= []
    for (const [i, buy] of [12, maximum].entries()) {
      if (run.changes[i]) continue
      const target = [20, 64, 8, buy]
      const [, before, pending] = await usage()
      assert.equal(before[0], i + 1)
      const start = pending?.[2] ?? (await height(await at())) + 22
      if (!pending)
        await send(
          call(7, 'Governance.UpdateLimits', '(u32,u32,(u8,u8,u8,u16))', [i + 1, start, target]),
        )
      const [, active, next] = await usage()
      assert.deepEqual(active, before)
      assert.deepEqual([next[0], next[2], next[4]], [i + 2, start, target])
      console.log('Scheduled', start, target)
      let tip = await at()
      for (let attempt = 0; attempt < 120 && (await height(tip)) < start + 1; attempt++) {
        await wait(1000)
        tip = await at()
      }
      assert((await height(tip)) >= start + 1)
      while ((await height(tip)) >= start - 1) {
        const h = await height(tip)
        const [, current, queued] = await usage(tip)
        assert.deepEqual([current, queued], h >= start ? [next, null] : [before, next])
        tip = (await api.rpc.chain.getHeader(tip)).parentHash.toHex()
      }
      run.changes.push({ start, before, next })
      save()
      console.log('Effective', start, target)
    }
    return
  }
  const totals = () => read(5, 'Estate.Totals', '(u64,u64,u64,[u64;2])')
  const token = () => read(3, 'Residents.TokenOf', 'u64', owner.slice(2))
  const pos = async () =>
    (
      await read(
        4,
        'WorldMobility.Position',
        'Option<(u64,u64,u32,Option<(H256,u128)>)>',
        encode('u64', 1),
      )
    ).slice(0, 2)
  if (step === 'stock') {
    if (!(await token())) {
      const end = (await height(await at())) + 150
      await send(
        call(
          3,
          'Birth.Apply',
          '(u128,u64,Text,u32,u8,u32,u32,(u32,u32),Option<(u32,H256)>)',
          [1, cell(0), 'Bench', 24, 0, 1, end, [0, 1], null],
          unit,
        ),
      )
    }
    assert.equal(await token(), 1)
    assert.deepEqual(await pos(), [cell(0), 0])
    let count = (await totals())[0] - 108
    assert(count >= 0 && count <= supply)
    while (count < supply) {
      const ids = Array.from(
        { length: Math.min(maximum === 1024 ? 512 : 704, supply - count) },
        (_, i) => cell(count + i + 1),
      )
      const batch = []
      for (let i = 0; i < ids.length; i += 32) {
        const c = call(4, 'Distribution.Deliver', 'Vec<u64>', ids.slice(i, i + 32))
        batch.push(api.tx.gear.sendMessage(peers[4], c.payload, 30000000000, 0, true))
      }
      assert(batch.length * 30000000000 < max)
      await submit(api.tx.utility.batchAll(batch), pair)
      count += ids.length
      assert.equal((await totals())[0], 108 + count)
      console.log('Land received', count)
    }
    return
  }
  assert.equal((await totals())[0], supply + 108)
  assert.equal(await token(), 1)
  const controller = await read(3, 'Residents.Controller', 'Option<(H256,u64)>', encode('u64', 1))
  assert.deepEqual(controller, [owner, 1])
  await workload({
    step,
    run,
    save,
    owner,
    read,
    at,
    height,
    encode,
    estimate,
    call,
    send,
    totals,
    pos,
  })
})

async function workload({
  step,
  run,
  save,
  owner,
  read,
  at,
  height,
  encode,
  estimate,
  call,
  send,
  totals,
  pos,
}) {
  const key = (n) => encode('(H256,u128)', [owner, n])
  const receipt = (n) =>
    read(5, 'Settlement.Receipt', 'Option<(u8,u8,u32,Vec<u64>,u128,u128,u32)>', key(n))
  async function order(start, n, steps, nonce, wrong = false, overlap = 0, rotation = 0) {
    assert(start + n <= supply && steps >= n && steps <= maximum && (steps - n) % 2 === 0)
    const ids = Array.from({ length: n }, (_, i) => cell(start + i + 1))
    const mask = new Uint8Array(Math.ceil(n / 8))
    ids.forEach((_, i) => {
      if ((start + i + 1) % 2 === 0) mask[i >> 3] |= 1 << (i % 8)
    })
    const origin = await pos()
    assert.equal(origin[0], cell(start + overlap))
    const path = [origin[0]]
    if (overlap) {
      for (let j = overlap - 1; j >= 1; j--) path.push(cell(start + j))
    } else {
      while (path.length <= steps - n) path.push(ids[0], origin[0])
    }
    const packed = encodeRoute(path.concat(ids.slice(overlap ? 1 : 0)))
    assert.equal(packed.steps, steps)
    const route = [steps, Array.from(packed.packed)]
    const [target, price] = await read(
      4,
      'WorldMobility.QuoteRoute',
      'Option<(u64,u128)>',
      encode('(u64,(u16,Vec<u8>))', [origin[0], route]),
    )
    assert.equal(target, ids.at(-1))
    // Shift by pairs so the alternating priority bits still describe the same titles.
    if (rotation) ids.push(...ids.splice(0, (2 * rotation) % n))
    const fare = Number(price) + Number(wrong)
    const hash = await at()
    const args = [
      nonce,
      1,
      ids,
      [1, 1],
      (await height(hash)) + 120,
      Array.from(mask),
      [0, 1],
      [origin, route, fare],
    ]
    const c = call(
      5,
      'Operations.Buy',
      '(u128,u64,Vec<u64>,(u64,u32),u32,Vec<u8>,(u32,u32),((u64,u64),(u16,Vec<u8>),u128))',
      args,
      n * unit + fare,
    )
    return { c, ids, origin, hash }
  }
  async function checkTitles(ids, expected) {
    for (let i = 0; i < ids.length; i += 256) {
      const chunk = ids.slice(i, i + 256)
      const page = await read(
        5,
        'Estate.Page',
        'Vec<Option<(u64,u64,u32,u32,bool)>>',
        encode('Vec<u64>', chunk),
      )
      assert.equal(page.length, chunk.length)
      assert(page.every((p) => p && p[0] === expected && p[1] === expected))
    }
  }
  if (step === 'measure' && maximum === 4096) {
    assert.equal((await totals())[1], 0)
    run.range = []
    async function probe(n, rotation = 0, steps = n) {
      const { c, hash } = await order(0, n, steps, 200000 + n * 100 + rotation, false, 0, rotation)
      const row = { n, steps, rotation, hash }
      try {
        Object.assign(row, await estimate(c, hash))
      } catch (error) {
        if (
          !/not enough gas|ran out of gas|gas exceeds block limit|incomplete simulation/i.test(
            error.message,
          )
        )
          throw error
        row.failure = error.message.slice(0, 300)
      }
      run.range.push(row)
      save()
      console.log('Probe', n, steps, rotation, row.min ?? row.failure, row.burn ?? '')
      return !row.failure
    }
    let low = 0,
      high = maximum + 1
    for (const n of [1024, 1536, 2048, 2560, 3072, 3584, 4096]) {
      if (!(await probe(n))) {
        high = n
        break
      }
      low = n
    }
    assert(low >= 1024)
    while (high - low > 1) {
      const mid = Math.floor((low + high) / 2)
      if (await probe(mid)) low = mid
      else high = mid
    }
    run.lastEstimate = low
    // Recheck different signed target orders before spending any test balance.
    const selected = Math.floor(low / 64) * 64
    for (let i = 1; i <= 20; i++) assert(await probe(selected, i))
    run.selected = selected
    let reachable = 0,
      failed
    for (const n of [512, 1024, 1280, 1536, 1792, 2048, 2304, 2560]) {
      if (n > selected) break
      if (!(await probe(n, 0, maximum))) {
        failed = n
        break
      }
      reachable = n
    }
    // Folding back over one edge adds two steps, so only even counts are comparable.
    while (failed && failed - reachable > 2) {
      const middle = 2 * Math.floor((failed + reachable) / 4)
      if (await probe(middle, 0, maximum)) reachable = middle
      else failed = middle
    }
    run.longEstimate = reachable
    run.long = [1536, 1024, 512].find((n) => n <= reachable && n + selected <= supply) ?? 0
    save()
    assert.equal((await totals())[1], 0)
    return
  }
  if (step === 'measure') {
    const start = (await totals())[1]
    assert(start <= 1024)
    run.simulations = []
    for (const n of [8, 12, 16, 20, 24, 32, 64, 128, 256, 512, 768, 1024]) {
      for (const steps of new Set([n, 1024])) {
        const row = { n, steps, samples: [] }
        for (let i = 0; i < (n === 1024 ? 20 : 3); i++) {
          const { c, hash } = await order(
            start,
            n,
            steps,
            100000 + n * 100 + i * 2 + Number(steps !== n),
            false,
            0,
            i,
          )
          row.bytes = (c.payload.length - 2) / 2
          row.samples.push({ hash, ...(await estimate(c, hash)) })
        }
        console.log('Estimated', n, steps, row.bytes, row.samples[0].min, row.samples[0].burn)
        run.simulations.push(row)
        save()
      }
    }
    assert.equal((await totals())[1], start)
    return
  }
  const check = async ({ nonce, start, n, wrong, value, revision, overlap = 0 }) => {
    const r = await receipt(nonce)
    assert(r, 'missing receipt ' + nonce)
    const ids = Array.from({ length: n }, (_, i) => cell(start + 1 + i))
    assert.deepEqual(r.slice(0, 6), [
      2,
      wrong ? 0 : 2,
      0,
      wrong ? [] : ids.slice(overlap),
      wrong ? 0 : value - overlap * unit,
      wrong ? value : overlap * unit,
    ])
    const [[arrived], results] = await read(
      5,
      'Operations.PurchaseResult',
      'Option<((bool,u64,u64,u32),Vec<u8>)>',
      key(nonce),
    )
    assert.equal(arrived, !wrong)
    assert.deepEqual(
      Array.from(hexToU8a(results)),
      Array(n)
        .fill(wrong ? 1 : 0)
        .fill(3, 0, overlap),
    )
    if (!wrong) await checkTitles(ids, 1)
    if (step === 'buy') {
      assert.deepEqual(await pos(), [cell(start + (wrong ? 0 : n)), revision + (wrong ? 0 : 1)])
      assert.equal((await totals())[1], start + (wrong ? 0 : n))
      if (wrong) await checkTitles(ids, 0)
    }
    return r
  }
  if (step === 'audit') {
    for (const row of run.purchases) await check(row)
    const money = await read(5, 'Settlement.Money', '(u128,u128,u128,u128,u128,u128,u128)')
    const [received, pending, due, sent, refunded, burned, chainBurned] = money.map(BigInt)
    assert.equal(
      received,
      run.purchases.reduce((s, r) => s + BigInt(r.value), 0n),
    )
    assert.equal(pending + due, 0n)
    assert.equal(
      refunded,
      run.purchases.reduce((s, r) => s + BigInt(r.wrong ? r.value : (r.overlap ?? 0) * unit), 0n),
    )
    assert.equal(received, sent + refunded + burned + chainBurned)
    assert.equal((await totals())[1], maximum === 4096 ? run.selected + run.long : 2048)
    console.log('Ledger', money)
    console.log('Audit OK', run.purchases.length, await totals(), await pos())
    return
  }
  if (maximum === 4096) {
    assert(run.selected >= 1024 && run.selected <= maximum)
    run.purchases ??= []
    for (const [nonce, start, n, steps] of [
      [30, 0, run.selected, run.selected],
      [31, run.selected, run.long, maximum],
    ]) {
      if (!n || run.purchases.some((row) => row.nonce === nonce)) continue
      assert.equal((await totals())[1], start)
      assert.equal(await receipt(nonce), null)
      const { c, origin } = await order(start, n, steps, nonce)
      const tx = await send(c)
      const row = {
        nonce,
        start,
        n,
        steps,
        wrong: false,
        value: c.value,
        revision: origin[1],
        ...tx,
      }
      const result = await check(row)
      run.purchases.push(row)
      save()
      console.log('Verified wide order', n, steps, result[3].length)
    }
    return
  }
  assert(run.simulations?.some((s) => s.n === 1024))
  run.purchases ??= []
  // A failed price check crosses the high bit. Each successful order buys fresh titles.
  const batches = [8, 12, 16, 20, 24, 32, 64, 128, 256, 1024]
  for (const [i, n] of [32, ...batches].entries()) {
    const nonce = i + 10,
      wrong = i === 0
    if (run.purchases.some((x) => x.nonce === nonce)) continue
    assert.equal(await receipt(nonce), null, 'inspect previous transaction before resuming')
    const start = (await totals())[1]
    const steps = n === 32 || n === 1024 ? 1024 : n
    const { c, origin } = await order(start, n, steps, nonce, wrong)
    const tx = await send(c)
    const row = { nonce, start, n, steps, wrong, value: c.value, revision: origin[1], ...tx }
    const r = await check(row)
    run.purchases.push(row)
    save()
    console.log('Verified', n, steps, 'sold', r[3].length, 'refunded', r[5])
  }
  if (!run.replayed) {
    const row = run.purchases.at(-1)
    const previous = await receipt(row.nonce)
    await send(call(5, 'Operations.ResumePurchase', '(H256,u128)', [owner, row.nonce]))
    assert.deepEqual(await check(row), previous)
    run.replayed = true
    save()
    console.log('Replay OK')
  }
  if (!run.partial) {
    const start = 1536,
      n = 512,
      nonce = 21,
      steps = 558,
      overlap = 48
    assert.equal((await totals())[1], start + overlap)
    assert.equal(await receipt(nonce), null)
    const { c, origin } = await order(start, n, steps, nonce, false, overlap)
    const tx = await send(c)
    const row = {
      nonce,
      start,
      n,
      steps,
      wrong: false,
      value: c.value,
      revision: origin[1],
      overlap,
      ...tx,
    }
    const r = await check(row)
    run.purchases.push(row)
    run.partial = true
    save()
    console.log('Partial', n, 'sold', r[3].length, 'refunded', r[5])
  }
}
