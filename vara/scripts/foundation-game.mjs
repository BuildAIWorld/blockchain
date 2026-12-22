// Real signed actions on a disposable chain only.
import { buildPrograms } from './foundation-build.mjs'
import { deploy } from './foundation-deploy.mjs'
import { withProjectNode } from './project-node.mjs'
import { record } from './measure.mjs'
import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
import { unit } from '../dist/registry.js'
import { u8aToHex } from '@polkadot/util'

export async function game(ctx, session) {
  const { api, alice, costs, owner, read, encode, call, page, at } = session
  const { solara } = ctx
  const height = async () => Number((await api.query.gear.blockNumber()).toString())
  const expiry = async () => (await height()) + 90
  const send = async (role, key, type, args, value = 0n, gas = 65000000000, pair = alice) => {
    const params = encode(type, args)
    const tx = call(role, key, params, value, gas)
    return costs.execute(tx, pair, key, { id: session.address(role), params, value })
  }
  const scope = [0, 1]
  const territory = await read(
    4,
    'GeographyView.Territory',
    '(u32,u64,u32,u64,u64,Vec<u64>)',
    '',
    5,
  )
  const c = territory[5][0]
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
  const title = () =>
    read(5, 'Estate.Title', 'Option<(i8,u8,u64,u64,u64,u8,u64,u64,u64)>', encode('u64', c), 3)
  await send(
    5,
    'Operations.Buy',
    '(u128,u64,Vec<u64>,(u64,u32),u32,u8,(u32,u32))',
    [3, 1, [c], [1, 1], await expiry(), 0, scope],
    unit,
  )
  assert.equal((await title())[2], 1)
  const harvest = async (n, k, count) =>
    send(5, 'Operations.Harvest', '(u128,u64,u64,u8,u32,u32,u64,(u64,u32),u32,(u32,u32))', [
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
  const inventory = () => read(5, 'Estate.Inventory', '(u64,u64,u64)', encode('u64', 1), 3)
  assert.deepEqual(await inventory(), [2, 2, 1])
  await send(5, 'Operations.PrepareLand', '(u128,u64,u64,u64,(u64,u32),u32,(u32,u32))', [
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
  await move(7, c, 1, 1, true)
  for (let i = 0; i < 45 && (await receipt(4, 7))?.[1] === 1; i++) await wait(2000)
  const settlement = await receipt(4, 7)
  assert.equal(settlement?.[1], 2)
  assert.deepEqual(settlement[3], [c + 2])
  assert.equal((await read(5, 'Estate.Totals', '(u64,u64,u64,[u64;2])', '', 3))[0], 109)
  const blocks = []
  const last = (await api.rpc.chain.getHeader(await at())).number.toNumber()
  for (let number = beforeRound + 1; number <= last; number++) {
    const hash = (await api.rpc.chain.getBlockHash(number)).toHex()
    const state = await api.at(hash)
    const events = (await state.query.system.events()).map((x) => x.event)
    if (events.some((e) => e.method === 'TransactionFeePaid')) continue
    const rows = events.filter((e) => ['gear', 'balances'].includes(e.section))
    if (rows.length)
      blocks.push({ number, hash, events: rows.map((e) => [e.method, e.data.toJSON()]) })
  }
  record({ kind: 'round', settlement, blocks })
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
  assert.deepEqual((await pos()).slice(0, 2), [start, 2])
  record({ kind: 'checked', c, lines, settlement, b, at: await at(), control: await controller() })
}
if (import.meta.main) {
  const candidates = new Map([...buildPrograms()].filter(([i]) => i <= 6))
  await withProjectNode(async (ctx) => game(ctx, await deploy(ctx, candidates)))
}
