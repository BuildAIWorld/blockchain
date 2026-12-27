// Real signed actions on a disposable chain only.
import { buildPrograms } from './foundation-build.mjs'
import { deploy } from './foundation-deploy.mjs'
import { withProjectNode } from './project-node.mjs'
import { record } from './measure.mjs'
import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
import {
  openFoundation,
  gameQuote,
  gameReceipt,
  conditionsAt,
  residentAt,
  accountsAt,
  councilAt,
} from '../dist/index.js'
import { gameClient } from '../dist/foundationGame.js'
import { actions } from '../dist/services.js'
import { unit } from '../dist/registry.js'
import { u8aToHex } from '@polkadot/util'

export async function game(ctx, session, probe = false, commuteCosts = false) {
  const { api, alice, costs, owner, read, encode, call, page, at } = session
  const { solara } = ctx
  const land = session.colocated ? 4 : 5
  const estate = session.colocated ? 13 : 3
  const open = (who) =>
    openFoundation(
      { api, ws: ctx.ws, owner: who },
      { registry: session.address(0), world: u8aToHex(session.salt) },
    )
  const sdk = probe || session.stackProbe ? null : await open(owner)
  const owners = new Map([[owner, sdk]])
  const height = async () => Number((await api.query.gear.blockNumber()).toString())
  const expiry = async () => (await height()) + 90
  const send = async (role, key, type, args, value = 0n, gas = 65000000000, pair = alice) => {
    const params = encode(type, args)
    let tx = call(role, key, params, value, gas)
    if (sdk) {
      const who = u8aToHex(pair.publicKey)
      if (!owners.has(who)) owners.set(who, await open(who))
      const client = owners.get(who)
      const [n, , id] = args
      const common = { nonce: BigInt(n), token: 1, epoch: 1n }
      const last = args.at(-2)
      const travel = key === 'WorldMobility.Move' || key === 'WorldExploration.MoveAndRegister'
      const action = travel
        ? {
            ...common,
            kind: 'travel',
            path: [args[2][0], args[2][0] === start ? c : start],
            revision: BigInt(args[2][1]),
            targets: args.length === 7 ? [c + 2] : [],
            round: 1,
            until: last[4],
            fare: value - (args.length === 7 ? unit / 100n : 0n),
          }
        : key === 'Birth.Apply'
          ? {
              kind: 'birth',
              nonce: BigInt(n),
              tile: args[1],
              name: args[2],
              model: args[3],
              gender: args[4],
              until: args[6],
            }
          : key === 'Conversation.Say'
            ? {
                kind: 'say',
                token: 1,
                epoch: 1n,
                id,
                revision: 1n,
                previous: 0n,
                until: args[5],
                text: args[6],
              }
            : key === 'Operations.Buy'
              ? {
                  ...common,
                  kind: 'buy',
                  ids: id,
                  path: [c],
                  revision: 1n,
                  fare: 0n,
                  priority: args[5],
                  until: args[4],
                }
              : key === 'Operations.Harvest'
                ? {
                    ...common,
                    kind: 'harvest',
                    id,
                    resource: args[3],
                    remaining: args[4],
                    count: args[5],
                    revision: 1n,
                    until: last,
                  }
                : key === 'Operations.PrepareLand'
                  ? {
                      ...common,
                      kind: 'prepare',
                      id,
                      revision: 1n,
                      until: last,
                    }
                  : {
                      ...common,
                      kind: 'handover',
                      action: args[1],
                      target: args[3],
                      ticket: BigInt(args[4]),
                      epoch: BigInt(args[5][0]),
                      until: last,
                    }
      const quote = await gameQuote(client, await client.snapshot(), action)
      assert.equal(quote.program, session.address(role))
      assert.equal(quote.payload, client.target(role, key, params).payload)
      assert.equal(quote.value, value)
      tx = api.tx.gear.sendMessage(quote.program, quote.payload, gas, quote.value, true)
    }
    return costs.execute(tx, pair, key, {
      id: session.address(role),
      params,
      value,
    })
  }
  const scope = [0, 1]
  const territory = await read(
    4,
    'GeographyView.Territory',
    '(u32,u64,u32,u64,u64,Vec<u64>)',
    '',
    5,
  )
  let c = territory[5][0]
  if (commuteCosts || session.history) {
    assert(!probe)
    const { commuteCenter } = await import('./commute.mjs')
    c = await commuteCenter(territory[5], (origin, path) =>
      read(
        4,
        'WorldMobility.QuoteRoute',
        'Option<(u64,u128)>',
        encode('(u64,(u16,Vec<u8>))', [origin, path]),
        8,
      ),
    )
  }
  const start = c + 1
  const stock = page.find((p) => p[0] === c)[6]
  const receipt = (role, n) =>
    read(
      role,
      'Settlement.Receipt',
      'Option<(u8,u8,u32,Vec<u64>,u128,u128,u32)>',
      encode('(H256,u128)', [owner, n]),
      role === 4 ? 11 : 5,
    )
  const pos = () =>
    read(
      4,
      'WorldMobility.Position',
      'Option<(u64,u64,u32,Option<(H256,u128)>)>',
      encode('u64', 1),
      8,
    )
  const born = '(u128,u64,Text,u32,u8,u32,u32,(u32,u32),Option<(u32,H256)>)'
  await send(
    3,
    'Birth.Apply',
    born,
    [1, start, 'Visitor', 24, 0, 1, await expiry(), scope, null],
    unit,
    120000000000,
  )
  const birth = await receipt(3, 1)
  const pending = await read(3, 'Birth.Pending', 'Option<(u128,u8,u64)>', encode('H256', owner), 4)
  record({ kind: 'birth', birth, pending })
  assert.equal(birth?.[1], 2)
  assert.deepEqual((await pos()).slice(0, 2), [start, 0])
  if (commuteCosts) {
    const { commute } = await import('./commute.mjs')
    return commute(ctx, {
      costs,
      program: session.address(4),
      owner,
      encode,
      c,
      foundation: true,
    })
  }
  const move = async (nonce, from, rev, dir, combined = false) => {
    const route = [1, [dir]]
    const [to, fare] = await read(
      4,
      'WorldMobility.QuoteRoute',
      'Option<(u64,u128)>',
      encode('(u64,(u16,Vec<u8>))', [from, route]),
      8,
    )
    const args = [nonce, 1, [from, rev], route]
    if (combined) args.push([1, [c + 2]])
    args.push([1, 1, 1, 1, await expiry()], scope)
    await send(
      4,
      combined ? 'WorldExploration.MoveAndRegister' : 'WorldMobility.Move',
      '(u128,u64,(u64,u64),(u16,Vec<u8>),' +
        (combined ? '(u32,Vec<u64>),' : '') +
        '(u64,u32,u16,u8,u32),(u32,u32))',
      args,
      BigInt(fare) + (combined ? unit / 100n : 0n),
      combined ? 165000000000 : 55000000000,
    )
    assert.deepEqual((await pos()).slice(0, 2), [to, rev + 1])
  }
  await move(2, start, 0, 0)
  await send(6, 'Conversation.Say', '(u64,u64,u64,u64,u64,u32,Text)', [
    1,
    1,
    c,
    1,
    0,
    await expiry(),
    'Hello',
  ])
  const lines = await read(
    6,
    'Conversation.Messages',
    'Vec<(u64,u64,u64,u64,u64,u32,u64,Text)>',
    encode('(u64,u64)', [c, 0]),
    2,
  )
  assert.deepEqual(lines[0].slice(0, 5), [1, c, 1, 1, 1])
  assert.equal(lines[0][7], 'Hello')
  if (probe) {
    await move(11, c, 1, 1)
    await move(12, start, 2, 0)
  }
  const title = () =>
    read(
      land,
      'Estate.Title',
      'Option<(i8,u8,u64,u64,u64,u8,u64,u64,u64)>',
      encode('u64', c),
      estate,
    )
  await send(
    land,
    'Operations.Buy',
    '(u128,u64,Vec<u64>,(u64,u32),u32,Vec<u8>,(u32,u32),((u64,u64),(u16,Vec<u8>),u128))',
    [3, 1, [c], [1, 1], await expiry(), [0], scope, [[c, probe ? 3 : 1], [0, []], 0]],
    unit,
  )
  assert.equal((await title())[2], 1)
  const harvest = async (n, k, count) =>
    send(land, 'Operations.Harvest', '(u128,u64,u64,u8,u32,u32,u64,(u64,u32),u32,(u32,u32))', [
      n,
      1,
      c,
      k,
      stock[k],
      count,
      1,
      [1, 1],
      await expiry(),
      scope,
    ])
  await harvest(4, 0, 2)
  await harvest(5, 1, 1)
  const inventory = () => read(land, 'Estate.Inventory', '(u64,u64,u64)', encode('u64', 1), estate)
  assert.deepEqual(await inventory(), [2, 2, 1])
  await send(land, 'Operations.PrepareLand', '(u128,u64,u64,u64,(u64,u32),u32,(u32,u32))', [
    6,
    1,
    c,
    1,
    [1, 1],
    await expiry(),
    scope,
  ])
  assert.deepEqual(await inventory(), [2, 0, 0])
  assert.equal((await title())[1], 3)
  const beforeRound = await height()
  await move(7, c, probe ? 3 : 1, 1, true)
  for (let i = 0; i < 45 && (await receipt(4, 7))?.[1] === 1; i++) await wait(2000)
  const settlement = await receipt(4, 7)
  assert.equal(settlement?.[1], 2)
  assert.deepEqual(settlement[3], [c + 2])
  assert.equal((await read(land, 'Estate.Totals', '(u64,u64,u64,[u64;2])', '', estate))[0], 109)
  const blocks = []
  const last = (await api.rpc.chain.getHeader(await at())).number.toNumber()
  for (let number = beforeRound + 1; number <= last; number++) {
    const hash = (await api.rpc.chain.getBlockHash(number)).toHex()
    const state = await api.at(hash)
    const events = (await state.query.system.events()).map((x) => x.event)
    if (events.some((e) => e.method === 'TransactionFeePaid')) continue
    const rows = events.filter((e) => ['gear', 'balances'].includes(e.section))
    if (rows.length)
      blocks.push({
        number,
        hash,
        events: rows.map((e) => [e.method, e.data.toJSON()]),
      })
  }
  record({ kind: 'round', settlement, blocks })
  if (session.captureRound) await session.captureRound(blocks)
  if (probe) {
    const close = (role, n) => call(role, 'Recovery.Close', encode('(H256,u128)', [owner, n]))
    await session.batch('release-sample', close(4, 2), close(land, 4))
  }
  const b = u8aToHex(solara.publicKey)
  const available = (await api.query.system.account(solara.publicKey)).data.free.toBigInt()
  if (available < 100n * unit)
    await costs.execute(
      api.tx.balances.transferKeepAlive(solara.publicKey, 100n * unit - available),
      alice,
      'fund-test-wallet',
    )

  const controller = () =>
    read(3, 'Residents.Controller', 'Option<(H256,u64)>', encode('u64', 1), 2)
  for (const [epoch, from, to] of [
    [1, alice, solara],
    [2, solara, alice],
  ]) {
    const receiver = u8aToHex(to.publicKey)
    const change = async (action, pair) =>
      send(
        3,
        'Residents.Handover',
        '(u128,u8,u64,H256,u64,(u64,u32),u32,(u32,u32))',
        [
          epoch * 10 + action,
          action,
          1,
          receiver,
          action === 7 ? 0 : epoch,
          [epoch, 1],
          await expiry(),
          scope,
        ],
        action === 7 ? unit : 0n,
        55000000000,
        pair,
      )
    await change(7, from)
    await change(8, to)
    assert.deepEqual(await controller(), [receiver, epoch + 1])
  }
  assert.equal((await title())[2], 1)
  assert.deepEqual((await pos()).slice(0, 2), [start, probe ? 4 : 2])
  if (sdk) {
    const snap = await sdk.snapshot()
    const [result, person, climate, books] = await Promise.all([
      gameReceipt(snap, 4, 7n),
      residentAt(snap, 1),
      conditionsAt(snap, c),
      accountsAt(snap),
    ])
    const authority = await councilAt(snap)
    if (sdk.charter) assert.equal(authority?.technical[0], sdk.charter[0])
    else {
      assert.equal(authority, null)
      const game = gameClient(sdk, { api, ws: ctx.ws, owner }, undefined, new WeakMap())
      const map = await game.snapshot()
      const services = await game.services(map)
      assert.equal(map.person.serial, 1)
      assert.equal(map.person.controllerVersion, 3n)
      assert.equal(map.position.id, start)
      assert.equal(map.plots.length, 109)
      assert.equal(services.charter, undefined)
      assert.equal(services.workshop, undefined)
      assert.deepEqual(actions(services), [])
      for (const action of ['lock', 'reserve'])
        await assert.rejects(game.quoteService(services, action), /SERVICE_UNAVAILABLE/)
      record({
        kind: 'static-game',
        at: map.at,
        position: map.position,
        services,
      })
    }
    assert.equal(result.pending, null)
    assert.deepEqual(result.receipt, settlement)
    assert.deepEqual(person.controller.slice(0, 2), [owner, 3])
    assert.deepEqual(person.position.slice(0, 2), [start, 2])
    assert(climate.local && climate.stock[4])
    assert.equal((await conditionsAt(snap, c + 3)).local, null)
    record({ kind: 'client', result, person, climate, books })
  }
  record({
    kind: 'checked',
    c,
    lines,
    settlement,
    b,
    at: await at(),
    control: await controller(),
  })
  return c
}
if (import.meta.main) {
  const colocated = process.argv.includes('--colocated')
  const metering = colocated || process.argv.includes('--metering')
  const commuteCosts = process.argv.includes('--measure-move')
  if (commuteCosts) assert(!metering && process.argv.length === 3)
  const builds = buildPrograms(undefined, { metering, colocated })
  if (commuteCosts) (await import('./foundation-abi.mjs')).checkMetadata(builds)
  const candidates = new Map([...builds].filter(([i]) => i <= 6))
  await withProjectNode(async (ctx) =>
    game(ctx, await deploy(ctx, candidates, { metering }), metering, commuteCosts),
  )
}
