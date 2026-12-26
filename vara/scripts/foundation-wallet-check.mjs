// Run the same game adapter as the static build, with a signer restricted to this disposable DEV.
import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
import { u8aToHex } from '@polkadot/util'
import { VARA_LOCAL, openFoundation } from '../dist/index.js'
import { unit } from '../dist/registry.js'
import { gameClient } from '../dist/foundationGame.js'
import { buildPrograms } from './foundation-build.mjs'
import { isolatedWorld } from './foundation-dev.mjs'
import { councilSession } from './foundation-session.mjs'
import { submit } from './chain.mjs'
import { withProjectNode } from './project-node.mjs'

const programs = buildPrograms()
await withProjectNode(async (ctx) => {
  const { api, ws, alice, solara } = ctx
  const id = (pair) => u8aToHex(pair.publicKey)
  const { client: world, pin: manifest } = await isolatedWorld(ctx, programs)
  const pin = { registry: world.registry, world: world.world }
  const address = (role) => world.peers[role]
  const { encode } = world
  const { council, decide } = await councilSession(ctx, world, manifest)
  await decide('grant', 1)
  const payments = []
  let signatures = 0
  async function connect(pair) {
    const connection = { api, ws, owner: id(pair) }
    const client = await openFoundation(connection, pin)
    const player = {
      address: pair.address,
      network: 'vara',
      genesis: VARA_LOCAL,
      expiresAt: Date.now() + 1800000,
    }
    const wallet = { accounts: [{ address: pair.address }] }
    let target
    const signer = {
      async signPayload(data) {
        assert.equal(data.genesisHash, VARA_LOCAL)
        const call = api.registry.createType('Call', data.method)
        assert.equal(call.section, 'gear')
        assert.equal(call.method, 'sendMessage')
        assert.equal(call.args[0].toHex(), target)
        return {
          id: ++signatures,
          ...api.registry
            .createType('ExtrinsicPayload', data, { version: data.version })
            .sign(pair),
        }
      },
    }
    const game = gameClient(client, connection, player, new WeakMap([[wallet, signer]]))
    async function send(role, quote) {
      target = address(role)
      assert.equal(quote.endpoint, target)
      assert(quote.canPay)
      const before = signatures
      const result = await quote.submit(wallet)
      assert.equal(signatures, before + 1)
      await assert.rejects(quote.submit(wallet), /STALE/)
      if (quote.nonce) {
        assert.deepEqual(await game.receipt(quote.nonce), result)
        assert([1, 2].includes(result.state))
        if (quote.value !== '0')
          payments.push({
            payer: connection.owner,
            nonce: quote.nonce,
            role,
            action: result.action,
          })
      }
      console.log('Wallet', role, quote.nonce, result?.action, result?.state)
      return result
    }
    return { ...game, send }
  }
  const game = await connect(alice)
  let frame = await game.snapshot()
  const c = frame.centers[0],
    start = c + 1
  assert.equal(frame.deployment, 29)
  assert.equal(frame.plots.length, 108)
  await game.send(
    3,
    await game.quote(
      'birth',
      [start],
      frame.round,
      { name: 'Visitor', model: 24, gender: 0 },
      frame,
    ),
  )
  frame = await game.snapshot()
  assert.equal(frame.person.serial, 1)
  assert.equal(frame.position.id, start)
  const travel = async (from, dir, to, targets = []) => {
    const [end, fare] = await (
      await world.snapshot()
    ).read(
      4,
      'WorldMobility.QuoteRoute',
      'Option<(u64,u128)>',
      encode('(u64,(u16,Vec<u8>))', [from, [1, [dir]]]),
    )
    assert.equal(end, to)
    return game.quoteTravel(await game.snapshot(), [from, to], BigInt(fare), targets)
  }
  await game.send(4, await travel(start, 0, c))
  await assert.rejects(game.quoteTravel(frame, [start, c], 0n), /QUOTE_CHANGED/)
  frame = await game.snapshot()
  assert.equal(frame.position.id, c)
  await game.send(6, await game.quoteSpeech(frame, c, 'Hello'))
  frame = await game.snapshot()
  assert.equal((await game.messages(frame.at, c))[0].text, 'Hello')
  assert.equal((await game.people(frame, [c]))[0].serial, 1)
  for (const action of ['buy', 'wood', 'wood', 'ore', 'prepare']) {
    frame = await game.snapshot()
    await game.send(5, await game.quote(action, [c], frame.round, undefined, frame))
  }
  frame = await game.snapshot()
  assert.equal(frame.wood, 0)
  assert.equal(frame.ore, 0)
  const combined = await travel(c, 1, start, [c + 2])
  await game.send(4, combined)
  for (let i = 0; i < 50 && (await game.receipt(combined.nonce))?.state === 1; i++) await wait(2000)
  assert.equal((await game.receipt(combined.nonce)).state, 2)
  const arrived = await game.snapshot()
  assert.deepEqual((await game.journey(arrived.at, 1, 2)).path, [c, start])
  assert.equal((await game.exploration(arrived.at, combined.nonce)).state, 2)
  assert.equal((await game.orderAt(arrived.at, combined.nonce)).business.state, 2)
  const available = (await api.query.system.account(solara.publicKey)).data.free.toBigInt()
  if (available < 100n * unit)
    await submit(
      api.tx.balances.transferKeepAlive(solara.publicKey, 100n * unit - available),
      alice,
      () => {},
    )
  const next = await connect(solara)
  await game.send(
    3,
    await game.quoteHandover(
      { serial: 1, target: solara.address, action: 'offer' },
      arrived.protocol.rules.version,
    ),
  )
  const { ticket } = (await next.snapshot()).transfers.incoming[0]
  await next.send(
    3,
    await next.quoteHandover({ serial: 1, target: solara.address, action: 'accept', ticket }),
  )
  const after = await next.snapshot()
  assert.equal(after.person.controllerVersion, 2n)
  assert.equal(after.position.id, start)
  assert.equal(after.plots.find((p) => p.id === c).ownerSerial, 1)
  assert.equal((await game.snapshot()).person, undefined)
  assert.equal(signatures, 11)
  const services = await next.services(after)
  assert.equal(services.charter.stage, 1)
  await next.send(8, await next.quoteService(services, 'lock'))
  assert((await next.services(await next.snapshot())).charter.bond)
  assert.equal(signatures, 12)
  const final = await council.snapshot()
  assert.equal(final.population, 1)
  assert.equal(final.count, 109)
  for (const { payer, nonce, role, action } of payments) {
    const row = await council.order(final.hash, payer, nonce)
    console.log('Order', role, action, row?.state, row?.paid)
    assert.equal(row.action, action)
    assert.equal(row.state, 2)
  }
  assert(payments.length >= 5)
  for (let i = 0; i < 2; i++) {
    const map = await next.snapshot()
    await next.send(5, await next.quote('wood', [c], map.round, undefined, map))
  }
  for (const [role, action] of [
    [5, 'reserve'],
    [9, 'make'],
  ]) {
    const state = await next.services(await next.snapshot())
    await next.send(role, await next.quoteService(state, action))
  }
  const made = await next.services(await next.snapshot())
  assert.equal(made.workshop.issued, 1)
  assert(made.workshop.order.source)
  await decide('revoke', 2)
  assert((await next.services(await next.snapshot())).workshop.closed)
  const finished = await council.snapshot()
  assert.equal(signatures, 16)
  console.log('Wallet verified', signatures, finished.hash)
  council.logout()
})
