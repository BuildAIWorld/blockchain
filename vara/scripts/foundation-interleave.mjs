// A07/A10. Real DEV signers, unmodified programs and a disposable database.
// Keep the finalized observations for independent replay, including failed requests.
import assert from 'node:assert/strict'
import { setTimeout as delay } from 'node:timers/promises'
import { u8aToHex } from '@polkadot/util'
import { gameReceipt, openFoundation, residentAt } from '../dist/index.js'
import { unit } from '../dist/registry.js'
import { publicViews } from '../dist/foundationViews.js'
import { orderAt } from '../dist/foundationReceipt.js'
import { submit } from './chain.mjs'
import { buildPrograms } from './foundation-build.mjs'
import { checkMetadata } from './foundation-abi.mjs'
import { isolatedWorld } from './foundation-dev.mjs'
import { measureReads } from './foundation-reads.mjs'
import { record } from './measure.mjs'
import { withRestart } from './project-node.mjs'

const programs = buildPrograms()
checkMetadata(programs)
const id = (pair) => u8aToHex(pair.publicKey)
const height = async (api) => Number((await api.query.gear.blockNumber()).toString())
const scope = [0, 1]
const gas = 55000000000
const connection = ({ api, ws, alice }, client) => ({
  api,
  ws,
  owner: id(alice),
  program: client.registry,
})

function actions(ctx, client, start, fare) {
  const { api, alice } = ctx
  const { encode } = client
  const target = (role, key, type, fields, value = 0n, limit = gas) => {
    const { program, payload } = client.target(role, key, encode(type, fields))
    return api.tx.gear.sendMessage(program, payload, limit, value, true)
  }
  const birth = (name, end) =>
    target(
      3,
      'Birth.Apply',
      '(u128,u64,Text,u32,u8,u32,u32,(u32,u32),Option<(u32,H256)>)',
      [1, start, name, 24, 0, 1, end, scope, null],
      unit,
      120000000000,
    )
  const say = (epoch, revision, previous, end, text) =>
    target(6, 'Conversation.Say', '(u64,u64,u64,u64,u64,u32,Text)', [
      1,
      epoch,
      start - (revision % 2),
      revision,
      previous,
      end,
      text,
    ])
  const move = (nonce, epoch, revision, end, limit = gas) =>
    target(
      4,
      'WorldMobility.Move',
      '(u128,u64,(u64,u64),(u16,Vec<u8>),(u64,u32,u16,u8,u32),(u32,u32))',
      [
        nonce,
        1,
        [start - (revision % 2), revision],
        [1, [revision % 2]],
        [epoch, 1, 1, 1, end],
        scope,
      ],
      BigInt(fare[revision % 2]),
      limit,
    )
  const handover = (action, epoch, receiver, end) =>
    target(
      3,
      'Residents.Handover',
      '(u128,u8,u64,H256,u64,(u64,u32),u32,(u32,u32))',
      [
        epoch * 10 + action,
        action,
        1,
        id(receiver),
        action === 7 ? 0 : epoch,
        [epoch, 1],
        end,
        scope,
      ],
      action === 7 ? unit : 0n,
    )
  const close = () => target(4, 'Recovery.Close', '(H256,u128)', [id(alice), 50], 0n, 25000000000)
  const until = async () => (await height(api)) + 90
  async function batch(label, pair, ...calls) {
    let hash
    const events = await submit(api.tx.utility.batchAll(calls), pair, (h) => {
      hash = h
    })
    const view = await api.at(hash)
    const gear = (await view.query.system.events())
      .filter((r) => r.event.section === 'gear')
      .map(({ event }) => [event.method, event.data.toJSON()])
    assert(events.some((e) => e.method === 'BatchCompleted'))
    const block = Number((await view.query.gear.blockNumber()).toString())
    record({
      kind: 'batch',
      label,
      hash,
      block,
      signer: id(pair),
      gear,
      calls: calls.map((c) => c.method.args.map((v) => v.toJSON())),
    })
    return client.snapshot(hash)
  }
  async function observe(label, s, nonces = []) {
    const person = await residentAt(s, 1)
    const views = publicViews(client, (at) => {
      assert.equal(at, s.at)
      return s
    })
    const [east, west, rate] = await Promise.all([
      views.messages(s.at, start),
      views.messages(s.at, start - 1),
      s.read(6, 'Conversation.Rate', '(u64,u32)', encode('u64', 1)),
    ])
    const orders = []
    for (const n of nonces) orders.push(await gameReceipt(s, 4, BigInt(n)))
    const data = { person, east, west, rate, orders }
    record({ kind: 'observed', label, ...data })
    return data
  }
  return { birth, say, move, handover, close, until, batch, observe }
}

async function before(ctx) {
  const { api, alice, solara, keyring } = ctx
  const { client, pin } = await isolatedWorld(ctx, programs)
  const reg = connection(ctx, client)
  const initial = await client.snapshot()
  const territory = await initial.read(
    4,
    'GeographyView.Territory',
    '(u32,u64,u32,u64,u64,Vec<u64>)',
  )
  const start = territory[5][0] + 1
  const fare = []
  for (const d of [0, 1]) {
    const q = await initial.read(
      4,
      'WorldMobility.QuoteRoute',
      'Option<(u64,u128)>',
      client.encode('(u64,(u16,Vec<u8>))', [start - d, [1, [d]]]),
    )
    assert.equal(q[0], start - 1 + d)
    fare.push(q[1])
  }
  const world = { registry: client.registry, world: client.world }
  record({
    kind: 'start',
    world,
    start,
    fare,
    first: pin.block,
    peers: client.peers,
    owner: id(alice),
    receiver: id(solara),
  })
  const { birth, say, move, handover, until, batch, observe } = actions(ctx, client, start, fare)
  record({
    kind: 'reads',
    phase: 'empty',
    ...(await measureReads(reg, client, pin, initial.at, start)),
  })
  const guests = Array.from({ length: 32 }, (_, i) => keyring.addFromUri('//Alice//Visitor' + i))
  await submit(
    api.tx.utility.batchAll(
      [...guests, solara].map((pair) =>
        api.tx.balances.transferKeepAlive(pair.publicKey, 100n * unit),
      ),
    ),
    alice,
  )
  const born = await batch('birth', alice, birth('Traveller', await until()))
  await observe('birth', born)
  for (let i = 0; i < 32; i += 4) {
    const end = await until()
    await Promise.all(
      guests.slice(i, i + 4).map((p, j) => submit(birth('Visitor' + (i + j), end), p)),
    )
    record({ kind: 'guests', count: i + 4 })
  }
  let end = await until()
  const first = await batch(
    'same-cursor',
    alice,
    say(1, 0, 0, end, 'First'),
    say(1, 0, 0, end, 'Second'),
  )
  const firstState = await observe('same-cursor', first)
  const populated = await measureReads(reg, client, pin, first.at, start)
  record({ kind: 'reads', phase: 'populated', ...populated })
  end = await until()
  await observe(
    'invalid',
    await batch(
      'invalid',
      alice,
      say(1, 0, 0, end, 'Replay'),
      say(1, 0, 1, 1, 'Expired'),
      say(1, 0, 1, end, '界'.repeat(61)),
    ),
  )
  end = await until()
  await observe(
    'two-moves',
    await batch('two-moves', alice, move(2, 1, 0, end), move(3, 1, 0, end)),
    [2, 3],
  )
  end = await until()
  await observe(
    'revision',
    await batch(
      'revision',
      alice,
      say(1, 0, 1, end, 'Old position'),
      say(1, 1, 1, end, '界'.repeat(60)),
    ),
  )
  end = await until()
  await observe(
    'offer-move',
    await batch(
      'offer-move',
      alice,
      move(4, 1, 1, end),
      handover(7, 1, solara, end),
      say(1, 1, 2, end, 'While offering'),
    ),
    [4],
  )
  await observe('accept', await batch('accept', solara, handover(8, 1, solara, await until())))
  end = await until()
  await observe(
    'old-signer',
    await batch('old-signer', alice, say(2, 1, 2, end, 'Old signer'), move(5, 2, 1, end)),
    [5],
  )
  await observe(
    'new-signer',
    await batch('new-signer', solara, say(2, 1, 2, await until(), 'Received')),
  )
  await observe(
    'return-offer',
    await batch('return-offer', solara, handover(7, 2, alice, await until())),
  )
  await observe('return', await batch('return', alice, handover(8, 2, alice, await until())))
  end = await until()
  await observe(
    'stale-epoch',
    await batch(
      'stale-epoch',
      alice,
      say(1, 1, 3, end, 'Stale'),
      move(6, 1, 1, end),
      say(3, 1, 3, end, 'Returned'),
    ),
    [6],
  )
  const expiry = (await height(api)) + 14
  const interruption = await batch('interrupted', alice, move(50, 3, 1, expiry, 14500000000))
  const last = await observe('interrupted', interruption, [50])
  return {
    pin,
    world,
    firstAt: first.at,
    firstState,
    checkpoint: interruption.at,
    last,
    expiry,
    start,
    fare,
  }
}
async function after(
  ctx,
  { pin, world, firstAt, firstState, checkpoint, last, expiry, start, fare },
) {
  const { api, ws, alice } = ctx
  const client = await openFoundation({ api, ws, owner: id(alice) }, world)
  assert.equal((await api.rpc.chain.getBlockHash(1)).toHex(), pin.block)
  const { close, observe, batch, move, until } = actions(ctx, client, start, fare)
  assert.deepEqual(await observe('restored-first', await client.snapshot(firstAt)), firstState)
  assert.deepEqual(
    await observe('restored-checkpoint', await client.snapshot(checkpoint), [50]),
    last,
  )
  const reg = connection(ctx, client)
  record({
    kind: 'reads',
    phase: 'restored',
    ...(await measureReads(reg, client, pin, firstAt, start)),
  })
  for (let i = 0; i < 60 && (await height(api)) < expiry; i++) await delay(1000)
  assert((await height(api)) >= expiry)
  const recovered = await batch('close-twice', alice, close(), close())
  const data = await observe('close-twice', recovered, [50])
  const credit = await orderAt(reg, recovered, id(alice), '50', 4)
  record({ kind: 'credit', credit })
  const revision = data.person.position[1]
  const end = await until()
  const final = await batch('resume', alice, move(51, 3, revision, end), close())
  await observe('resume', final, [50, 51])
  record({ kind: 'complete', hash: final.at })
}
await withRestart(before, after)
