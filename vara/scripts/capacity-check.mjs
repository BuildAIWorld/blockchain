// ABI 32 DEV workload. Never open a node, use injected addresses or touch a pre-existing world.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { setTimeout as wait } from 'node:timers/promises'
import { createHash } from 'node:crypto'
import { worldPoint, worldId, encodeRoute } from '@myaiworld/protocol'
import { u8aToHex, hexToU8a } from '@polkadot/util'
import { blake2AsHex } from '@polkadot/util-crypto'
import { onDev, submit } from './chain.mjs'
import { save } from './project-control.mjs'
import {
  journalPath,
  reader,
  hard,
  defaults,
  limitsType,
  verifyChange,
  deployCheck,
} from './contract-release.mjs'
import reviewed from './foundation-contracts-v32.json' with { type: 'json' }
import previous from './game-dev-v29.json' with { type: 'json' }

const unit = 1e12
const deposit = 1e10
const id = (p) => u8aToHex(p.publicKey)
const line = (x, z, dx, dz, n) =>
  Array.from({ length: n }, (_, i) => worldId(x + dx * (i + 1), z + dz * (i + 1)))
const pageType = 'Vec<(u64,u64,bool,i8,u32,u32,[u32;2],u8)>'
const statusType = '(u32,u32,u32,u64,u128,Vec<u64>,Option<(u32,Vec<u64>,u128)>)'
const keyType = '(H256,u128)'
const buyType = '(u128,u64,Vec<u64>,(u64,u32),u32,Vec<u8>,(u32,u32),((u64,u64),(u16,Vec<u8>),u128))'
const priority = (targets, rows, now) => {
  const mask = Array(Math.ceil(targets.length / 8)).fill(0)
  targets.forEach((p, i) => {
    if (now < rows.get(p)[4]) mask[i >> 3] |= 1 << (i % 8)
  })
  return mask
}
const parcelType = '(u64,u64,bool,i8,u32,u32,[u32;2])'
const readJson = (p) => JSON.parse(readFileSync(p, 'utf8'))

export async function capacityCheck(ctx, step) {
  const { api, ws, keyring, alice } = ctx
  if (step === 'deploy') return deployCheck(ctx)
  const journal = readJson(journalPath)
  const { pin, peers, verified, at: initial } = journal
  assert.equal(pin.root.charter.founder, id(alice))
  assert.equal(pin.root.project, id(ctx.aurora))
  assert(!pin.control)
  assert(verified && pin.abi === 32 && pin.network === api.genesisHash.toHex())
  assert.equal((await api.rpc.chain.getBlockHash(1)).toHex(), previous.block)
  assert.equal(pin.block, previous.block)
  assert.notEqual(pin.root.origin, previous.root.origin)
  assert.deepEqual(
    pin.codes,
    reviewed.map((r) => r.codeId),
  )
  for (const [i, code] of pin.codes.entries()) {
    assert.equal(
      peers[i],
      blake2AsHex(
        Buffer.concat([
          Buffer.from('program_from_user'),
          hexToU8a(code),
          hexToU8a(pin.root.origin),
        ]),
      ),
    )
    assert.equal(
      (await api.query.gearProgram.programStorage(peers[i])).toJSON()?.active?.codeId,
      code,
    )
  }
  const client = reader(ctx, peers, reviewed)
  const { at, encode, read, usage, height } = client
  const file = '.local/capacity-check-' + pin.root.origin + '.json'
  const data = existsSync(file) ? readJson(file) : { world: pin.root.origin, transactions: [] }
  assert.equal(data.world, pin.root.origin)
  const log = () => save(file, data)
  const status = () => read(4, 'Rounds.Status', statusType, encode('u64', 0))
  const totals = () => read(5, 'Estate.Totals', '(u64,u64,u64,[u64;2])')
  const page = (hash) => read(4, 'GeographyView.Page', pageType, encode('u64', 0), hash)
  const pos = (a) =>
    read(
      4,
      'WorldMobility.Position',
      'Option<(u64,u64,u32,Option<(H256,u128)>)>',
      encode('u64', a.token),
    )
  const key = (a, nonce) => encode(keyType, [id(a.pair), nonce])
  const receipt = (role, a, nonce, hash) =>
    read(
      role,
      'Settlement.Receipt',
      'Option<(u8,u8,u32,Vec<u64>,u128,u128,u32)>',
      key(a, nonce),
      hash,
    )
  const send = async (pair, role, name, type, args, value = 0) => {
    const payload = reviewed[role].headers[name] + encode(type, args)
    assert(payload.startsWith('0x'))
    const gas = await ws.send('gear_calculateGasForHandle', [
      id(pair),
      peers[role],
      payload,
      value,
      true,
    ])
    const allocation = Math.ceil(gas.min_limit * 1.3)
    assert(allocation > 0 && allocation <= api.consts.gearGas.blockGasLimit.toNumber())
    const tx = api.tx.gear.sendMessage(peers[role], payload, allocation, value, true)
    let block
    const events = await submit(tx, pair, (h) => {
      block = h
    })
    const queued = events.find(
      (e) =>
        e.section === 'gear' && e.method === 'MessageQueued' && e.data[2].toHex() === peers[role],
    )
    assert(queued)
    const row = {
      name,
      block,
      message: queued.data[0].toHex(),
      minimum: gas.min_limit,
      estimatedBurn: gas.burned,
      value,
    }
    console.log('Finalized', name, block, gas.min_limit)
    data.transactions.push(row)
    log()
    return row
  }
  const original = await page(initial)
  assert.equal(original.length, 108)
  const occupied = new Set(original.map((r) => r[0]))
  const centers = (
    await read(4, 'GeographyView.Territory', '(u32,u64,u32,u64,u64,Vec<u64>)', '', initial)
  )[5]
  const choices = centers
    .map(worldPoint)
    .flatMap(({ x, z }) =>
      [-1, 1].map((dx) => {
        const start = worldId(x + dx, z - 1)
        const path = line(x + dx, z - 1, dx, 0, 20)
        return { start, path, x: x + dx, z: z - 1, dx }
      }),
    )
    .filter(
      (a) =>
        [1, 2].includes(original.find((r) => r[0] === a.start)?.[3]) &&
        a.path.every((p) => !occupied.has(p)),
    )
  const first = choices.find(
    (a) =>
      a.dx === -1 &&
      choices.some((b) => b.x === a.x + 2 && b.z === a.z && b.dx === 1) &&
      line(a.x - 1, a.z - 1, 1, 0, 5).every((p) => !occupied.has(p)),
  )
  assert(first)
  const second = choices.find((b) => b.x === first.x + 2 && b.z === first.z && b.dx === 1)
  const team = [first, second]
  for (const row of choices)
    if (team.length < 8 && !team.some((a) => a.path.some((p) => row.path.includes(p))))
      team.push(row)
  assert.equal(team.length, 8)
  const hand = (a) =>
    read(
      3,
      'Residents.Handovers',
      '(u64,bool,Option<(u64,H256,H256,u64,u32)>,Vec<(u64,H256,H256,u64,u32)>,u32)',
      id(a.pair).slice(2),
    )
  for (const [i, a] of team.entries()) {
    a.pair = keyring.addFromUri('//WorldDev//Capacity//' + i)
    a.label = 'Explorer ' + (i + 1)
  }
  if (step === 'birth') {
    const transfers = []
    for (const { pair } of team)
      if (
        (await api.query.system.account(pair.publicKey)).data.free.toBigInt() <
        1000n * BigInt(unit)
      )
        transfers.push(api.tx.balances.transferKeepAlive(pair.publicKey, 3000 * unit))
    if (transfers.length) await submit(api.tx.utility.batchAll(transfers), alice)
    for (let i = 0; i < 8; i += 4) {
      const [now] = await status()
      await Promise.all(
        team.slice(i, i + 4).map(async (a) => {
          if ((await hand(a))[1]) return
          return send(
            a.pair,
            3,
            'Birth.Apply',
            '(u128,u64,Text,u32,u8,u32,u32,(u32,u32),Option<(u32,H256)>)',
            [1, a.start, a.label, 24, 0, 1, now + 100, [0, 1], null],
            unit,
          )
        }),
      )
    }
  }
  for (const a of team) {
    const [, active] = await hand(a)
    const token = await read(3, 'Residents.TokenOf', 'u64', id(a.pair).slice(2))
    assert(active && token > 0, a.label + ' has no resident')
    const [actor, epoch] = await read(
      3,
      'Residents.Controller',
      'Option<(H256,u64)>',
      encode('u64', token),
    )
    assert.equal(actor, id(a.pair))
    Object.assign(a, { token, epoch })
  }
  const [now, round, deadline, revealed] = await status()
  const [bounds, current, pending, locked, players, entries] = await usage()
  console.log({ now, round, deadline, revealed, players, entries, current, totals: await totals() })
  assert.deepEqual(bounds, hard)
  if (step !== 'govern') assert.deepEqual([current[4], pending], [defaults, null])
  if (step === 'birth') {
    for (const a of team) assert.equal((await pos(a))[0], a.start)
    assert.equal(revealed, 108)
    data.residents = team.map((a) => a.token)
    log()
    return
  }
  const verifyRows = async (targets, hash) => {
    const rows = await page(hash)
    const byId = new Map(rows.map((r) => [r[0], r]))
    const [count, , , stock] = await totals()
    assert.equal(count, rows.length)
    assert.deepEqual(
      stock,
      [0, 1].map((i) => rows.reduce((n, p) => n + p[6][i], 0)),
    )
    for (const target of targets) {
      const row = byId.get(target)
      assert(row)
      const digest =
        '0x' +
        createHash('blake2s256')
          .update(Buffer.from(encode(parcelType, row.slice(0, 7)), 'hex'))
          .digest('hex')
      assert.deepEqual(
        await read(
          5,
          'Delivery.Receipt',
          'Option<(H256,Option<H256>)>',
          encode('u64', target),
          hash,
        ),
        [digest, null],
      )
    }
    return { count, stock }
  }
  if (step === 'survey' || step === 'conflict') {
    const full = step === 'survey'
    const n = full ? 2 : 3
    const sizes = [20, 12, 8, 8, 4, 4, 4, 4]
    const plans = full
      ? team.map((a, i) => a.path.slice(0, sizes[i]))
      : [line(first.x - 1, first.z - 1, 1, 0, 4), line(second.x - 1, second.z - 1, 1, 0, 4)]
    const used = plans.flat()
    const targets = [...new Set(used)]
    assert.equal(targets.length, full ? 64 : 6)
    const cost = (used.length - targets.length) * deposit
    if (!data[step]) {
      assert.equal(revealed, full ? 108 : 172)
      assert(!deadline && !players && !entries)
      assert.deepEqual(locked, current)
      assert.equal(
        new Set((await page()).map((r) => r[0]).concat(targets)).size,
        revealed + targets.length,
      )
      data[step] = { round, revealed, plans }
      log()
      const origins = await Promise.all(team.slice(0, plans.length).map(pos))
      const txs = await Promise.all(
        plans.map(async (targets, i) => {
          const a = team[i]
          const origin = origins[i].slice(0, 2)
          assert.equal(origin[0], a.start)
          if (i) await wait(3400)
          return send(
            a.pair,
            4,
            'WorldExploration.Register',
            '(u128,u64,(u64,u64),(u32,Vec<u64>),(u64,u32,u16,u8,u32),(u32,u32))',
            [n, a.token, origin, [round, targets], [a.epoch, 1, 1, 1, now + 100], [0, 1]],
            targets.length * deposit,
          )
        }),
      )
      data[step].registered = txs.at(-1).block
      log()
    }
    const attempt = data[step]
    assert.deepEqual(attempt.plans, plans)
    for (let i = 0; i < 70; i++) {
      const [h, r, d, count] = await status()
      if (r > attempt.round) {
        assert.equal(r, attempt.round + 1)
        assert.equal(count, attempt.revealed + targets.length)
        break
      }
      assert(d > 0 && h < d + 8, 'Round stalled at ' + JSON.stringify([h, r, d, count]))
      await wait(1200)
    }
    const hash = await at()
    const receipts = await Promise.all(plans.map((_, i) => receipt(4, team[i], n)))
    console.log(
      'Results',
      receipts.map((r) => r && [r[1], r[3].length, r[4], r[5]]),
    )
    for (const [i, r] of receipts.entries()) {
      assert(r && r[1] === 2 && r[2] === attempt.round)
      assert(r[3].every((p) => plans[i].includes(p)))
      assert.equal(r[4], r[3].length * deposit)
      assert.equal(r[4] + r[5], plans[i].length * deposit)
    }
    assert.equal(
      receipts.reduce((sum, r) => sum + r[5], 0),
      cost,
    )
    assert.deepEqual(new Set(receipts.flatMap((r) => r[3])), new Set(targets))
    const delivery = await verifyRows(targets, hash)
    assert.deepEqual((await usage()).slice(4), [0, 0])
    Object.assign(attempt, { hash, receipts, delivery })
    log()
    if (full && !attempt.replayed) {
      await send(alice, 4, 'Distribution.Deliver', 'Vec<u64>', targets.slice(0, 32))
      await send(alice, 4, 'Distribution.Deliver', 'Vec<u64>', targets.slice(32))
      assert.deepEqual(await verifyRows(targets, await at()), delivery)
      attempt.replayed = true
      log()
    }
    console.log('Verified', step, delivery)
    return
  }
  if (step === 'purchase') {
    assert(data.survey?.delivery && data.conflict?.delivery)
    const rows = new Map((await page()).map((r) => [r[0], r]))
    const choices = team
      .map((a, i) => {
        const path = data.survey.plans[i]
        const sale = path.filter((p) => rows.get(p)[2])
        const end = path.length - 1
        return { a, path, sale, end, index: i }
      })
      .filter((v) => v.path.length >= defaults[3] && v.sale.length > 0)
      .sort((a, b) => b.sale.length - a.sale.length)
    assert(choices.length)
    if (!data.order) {
      const { a, path, sale, end, index } = choices[0]
      const eligible = path.slice(0, end).filter((p) => sale.includes(p))
      const unavailable = path.slice(0, end).filter((p) => !sale.includes(p))
      const targets = [...eligible, ...unavailable].slice(0, defaults[3] - 1).concat(path[end])
      const won = targets.filter((p) => sale.includes(p))
      const mask = priority(targets, rows, now)
      const trip = [a.start]
      while (trip.length + end + 1 < defaults[4] + 1) trip.push(path[0], a.start)
      trip.push(...path.slice(0, end + 1))
      const { steps, packed } = encodeRoute(trip)
      assert.equal(steps, defaults[4])
      const route = [steps, Array.from(packed)]
      const [last, fare] = await read(
        4,
        'WorldMobility.QuoteRoute',
        'Option<(u64,u128)>',
        encode('(u64,(u16,Vec<u8>))', [a.start, route]),
      )
      assert.equal(last, path[end])
      assert.equal(targets.length, defaults[3])
      assert(won.length && targets.every((p) => trip.includes(p)))
      data.order = { index, targets, mask, won, route, fare, last }
      log()
    }
    const { index, targets, mask, won, route, fare, last } = data.order
    const a = team[index]
    for (const nonce of [4, 5]) {
      const invalid = nonce === 4
      const amount = targets.length * unit + fare + Number(invalid)
      let result = await receipt(5, a, nonce)
      if (!result) {
        const origin = (await pos(a)).slice(0, 2)
        assert.deepEqual(origin, [a.start, 0])
        await send(
          a.pair,
          5,
          'Operations.Buy',
          buyType,
          [
            nonce,
            a.token,
            targets,
            [a.epoch, 1],
            now + 100,
            mask,
            [0, 1],
            [origin, route, fare + Number(invalid)],
          ],
          amount,
        )
        result = await receipt(5, a, nonce)
      }
      console.log('Buy', nonce, mask, result)
      assert(result)
      assert.equal(result[4] + result[5], amount)
      assert.deepEqual(result[3], invalid ? [] : won)
      assert.equal(result[4], invalid ? 0 : won.length * unit + fare)
      const [[arrived], reasons] = await read(
        5,
        'Operations.PurchaseResult',
        'Option<((bool,u64,u64,u32),Vec<u8>)>',
        key(a, nonce),
      )
      assert.equal(arrived, !invalid)
      assert.equal(hexToU8a(reasons).length, targets.length)
      const terms = await read(
        5,
        'Settlement.OrderTerms',
        'Option<(u32,u32,u64,u128,Vec<u64>,u32,u32,H256,Vec<u8>)>',
        key(a, nonce),
      )
      assert.deepEqual(terms[4], targets)
      assert.deepEqual(Array.from(hexToU8a(terms[8])), mask)
      data.order['receipt' + nonce] = result
      log()
    }
    const position = await pos(a)
    assert.deepEqual(position.slice(0, 2), [last, 1])
    for (const p of targets) {
      const title = await read(
        5,
        'Estate.Title',
        'Option<(i8,u8,u64,u64,u64,u8,u64,u64,u64)>',
        encode('u64', p),
      )
      assert.equal(title[2], won.includes(p) ? a.token : 0)
    }
    if (!data.order.replayed) {
      await send(a.pair, 5, 'Operations.ResumePurchase', keyType, [id(a.pair), 5])
      assert.deepEqual(await receipt(5, a, 5), data.order.receipt5)
      assert.deepEqual(await pos(a), position)
      data.order.replayed = await at()
      log()
    }
    return
  }
  if (step === 'govern') {
    assert(data.order?.replayed)
    // Use the same thirteen targets on each side of the scheduled change.
    // The first resident revealed a straight 20-plot corridor during survey.
    const boundary = async (nonce, steps, allowed) => {
      if (data['boundary' + nonce]) return
      const a = team[0]
      const origin = (await pos(a)).slice(0, 2)
      const corridor = [a.start, ...data.survey.plans[0]]
      const offset = corridor.indexOf(origin[0])
      assert(offset >= 0 && offset % 2 === 0)
      const path = corridor.slice(0, offset + 1).reverse()
      while (path.length + 20 < steps + 1) path.push(corridor[1], a.start)
      path.push(...corridor.slice(1))
      const targets = corridor.slice(-13)
      const quote = async (cells) => {
        const route = encodeRoute(cells)
        const packed = [route.steps, Array.from(route.packed)]
        const result = await read(
          4,
          'WorldMobility.QuoteRoute',
          'Option<(u64,u128)>',
          encode('(u64,(u16,Vec<u8>))', [origin[0], packed]),
        )
        return [packed, result]
      }
      const [route, [end, fare]] = await quote(path)
      assert.equal(route[0], steps)
      assert.equal(end, targets.at(-1))
      assert.equal((await quote(path.concat(corridor.at(-2))))[1], null)
      const rows = new Map((await page()).map((row) => [row[0], row]))
      const h = await height(await at())
      const amount = unit * targets.length + fare
      const mask = priority(targets, rows, h)
      if (!(await receipt(5, a, nonce))) {
        await send(
          a.pair,
          5,
          'Operations.Buy',
          buyType,
          [nonce, a.token, targets, [a.epoch, 1], h + 120, mask, [0, 1], [origin, route, fare]],
          amount,
        )
      }
      const result = await receipt(5, a, nonce)
      const [[arrived], reasons] = await read(
        5,
        'Operations.PurchaseResult',
        'Option<((bool,u64,u64,u32),Vec<u8>)>',
        key(a, nonce),
      )
      assert.equal(arrived, allowed)
      assert.equal(hexToU8a(reasons).length, targets.length)
      assert.equal(result[4] + result[5], amount)
      assert.equal(result[4], allowed ? result[3].length * unit + fare : 0)
      assert.deepEqual((await pos(a)).slice(0, 2), allowed ? [end, origin[1] + 1] : origin)
      data['boundary' + nonce] = { steps, targets, result, reasons, arrived, fare }
      log()
      console.log('Boundary', steps, targets.length, arrived, result[3].length)
    }
    for (const [i, values] of [hard, defaults].entries()) {
      if (journal.transitions[i]) continue
      await boundary(6 + i, i === 0 ? defaults[4] : hard[4], i === 1)
      const [bounds, active, queued] = await usage()
      assert.deepEqual(bounds, hard)
      const parent = i + 1
      // A previous run may have stopped after finality but before saving the transition.
      assert(active[0] === parent || active[0] === parent + 1)
      const existing = active[0] === parent ? queued : active
      const start = existing?.[2] ?? (await height(await at())) + 22
      if (!existing)
        await send(alice, 7, 'Governance.UpdateLimits', '(u32,u32,' + limitsType + ')', [
          parent,
          start,
          values,
        ])
      const pending = existing ?? (await usage())[2]
      assert.deepEqual([pending?.[2], pending?.[4]], [start, values])
      const transition = await verifyChange(ctx, client, parent, start, values)
      for (const [index, hash] of transition.blocks.entries()) {
        const manifest = await read(
          4,
          'WorldMobility.TravelManifest',
          '(u16,u16,u8,u16,u128,[u8;9])',
          '',
          hash,
        )
        assert.equal(manifest[3], (index === 0 ? transition.before[4] : values)[4])
      }
      journal.transitions.push(transition)
      save(journalPath, journal)
      console.log('Activated', start, values)
    }
    return
  }
  if (step === 'audit') {
    assert.equal(journal.transitions.length, 2)
    const hash = journal.transitions[1].blocks[2]
    const [bounds, active, next] = await usage(hash)
    assert.deepEqual([bounds, active[4], next], [hard, defaults, null])
    assert.deepEqual(data.boundary6.targets, data.boundary7.targets)
    const sold = new Map()
    let paid = 0
    let refunded = 0
    for (const [nonce, actor, expected] of [
      [4, team[data.order.index], data.order.receipt4],
      [5, team[data.order.index], data.order.receipt5],
      [6, team[0], data.boundary6.result],
      [7, team[0], data.boundary7.result],
    ]) {
      const row = await receipt(5, actor, nonce, hash)
      assert.deepEqual(row, expected)
      paid += row[4]
      refunded += row[5]
      for (const id of row[3]) {
        assert(!sold.has(id))
        sold.set(id, actor.token)
      }
    }
    const titles = await read(
      5,
      'Estate.Page',
      'Vec<Option<(u64,u64,u32,u32,bool)>>',
      encode('Vec<u64>', [...sold.keys()]),
      hash,
    )
    assert.deepEqual(
      titles.map((row) => row.slice(0, 2)),
      [...sold.values()].map((token) => [token, 1]),
    )
    const totals = await read(5, 'Estate.Totals', '(u64,u64,u64,[u64;2])', '', hash)
    assert.equal(totals[1], sold.size)
    const ledger = await read(
      5,
      'Settlement.Money',
      '(u128,u128,u128,u128,u128,u128,u128)',
      '',
      hash,
    )
    const project = (sold.size * unit) / 2
    assert.deepEqual(ledger, [paid + refunded, 0, 0, project, refunded, paid - project, 0])
    console.log('Verified final titles and ledger', hash, sold.size, ledger)
    return
  }
  if (step === 'report') {
    assert(data.order?.replayed && data.conflict?.delivery && data.survey?.replayed)
    const gasPrice = BigInt(api.consts.gearBank.gasMultiplier.toJSON().valuePerGas)
    let payee
    const costs = []
    const measure = async (hash) => {
      const view = await api.at(hash)
      const events = (await view.query.system.events()).map((r) => r.event)
      const bank = (await view.query.gearBank.bankAddress()).toString()
      const money = events.filter((e) => e.section === 'balances')
      const fee = events.find((e) => e.method === 'TransactionFeePaid')?.data[1]
      if (!payee && fee)
        payee = money.find((e) => e.method === 'Deposit' && e.data[1].eq(fee))?.data[0].toString()
      assert(payee && payee !== bank)
      const amount = money
        .filter(
          (e) =>
            e.method === 'Transfer' &&
            e.data[0].toString() === bank &&
            e.data[1].toString() === payee,
        )
        .reduce((n, e) => n + e.data[2].toBigInt(), 0n)
      const messages = events
        .filter((e) => e.method === 'MessagesDispatched')
        .reduce((n, e) => n + e.data[0].toNumber(), 0)
      return {
        hash,
        gear: Number(await view.query.gear.blockNumber()),
        gas: Number(amount / gasPrice),
        messages,
      }
    }
    for (const hash of new Set(data.transactions.map((t) => t.block)))
      costs.push(await measure(hash))
    for (const wave of [data.survey, data.conflict]) {
      let cursor = wave.hash
      const follow = []
      for (let i = 0; i < 24 && cursor !== wave.registered; i++) {
        const row = await measure(cursor)
        if (row.messages) follow.unshift(row)
        cursor = (await api.rpc.chain.getHeader(cursor)).parentHash.toHex()
      }
      assert.equal(cursor, wave.registered)
      const active = await usage(wave.registered)
      assert.deepEqual(active.slice(4), [wave.plans.length, wave.plans.flat().length])
      assert(follow.length > 0)
      console.log('Round', wave.round, 'post-registration', follow)
      wave.follow = follow
    }
    assert(costs.every((c) => c.gas > 0 && c.messages > 0))
    console.log('Charged blocks', costs)
    data.costs = costs
    log()
  }
}
if (import.meta.main) {
  const step = process.argv[2]
  assert(
    ['deploy', 'birth', 'survey', 'conflict', 'purchase', 'report', 'govern', 'audit'].includes(
      step,
    ) && process.argv.length === 3,
  )
  await onDev((ctx) => capacityCheck(ctx, step))
}
