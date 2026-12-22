// Only the temporary stack run changes code IDs. Authorization is identical.
import { stackPrograms } from './stack-boundary.mjs'
import { query } from '../dist/registry.js'
import { u8aToHex } from '@polkadot/util'
import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
import { commute } from './commute.mjs'
import { buildPrograms } from './foundation-build.mjs'
import { checkMetadata } from './foundation-abi.mjs'
import { deploy } from './foundation-deploy.mjs'
import { game } from './foundation-game.mjs'
import { readPages } from './foundation-pages.mjs'
import { record } from './measure.mjs'
import { withProjectNode, withRestart } from './project-node.mjs'

const stack = process.argv[2] === '--stack-expiry'
const ordinary = buildPrograms()
checkMetadata(ordinary)
const programs = stack ? await stackPrograms(ordinary) : ordinary
const history = stack || process.argv[2] === '--through-expiry'
assert.equal(process.argv.length, history ? 3 : 2)

async function expirations(ctx, session, offers, capture) {
  const { api, alice, solara } = ctx
  assert.equal(offers.length, 2)
  const due = offers.map((n) => n + 600)
  const read = async (hash) => {
    const view = await api.at(hash)
    return { view, gear: Number((await view.query.gear.blockNumber()).toString()) }
  }
  const deadline = Date.now() + 45 * 60 * 1000
  let latest
  do {
    assert(Date.now() < deadline, 'DEV expiry timeout')
    await sleep(12000)
    latest = await read(await session.at())
  } while (latest.gear < due[1] + 3)
  const head = Number((await latest.view.query.system.number()).toString())
  for (let n = head; n > head - 80; n--) {
    const hash = (await api.rpc.chain.getBlockHash(n)).toHex()
    const { view, gear } = await read(hash)
    if (gear < due[0] - 1) break
    const events = (await view.query.system.events())
      .map((e) => e.event)
      .filter((e) => ['gear', 'balances'].includes(e.section))
      .map((e) => [e.method, e.data.toJSON()])
    const balances = await Promise.all(
      [alice, solara].map(async (who) =>
        (await view.query.system.account(who.publicKey)).data.free.toString(),
      ),
    )
    record({ kind: 'expiry', hash, number: n, gearHeight: gear, events, balances })
    if (events.length) await capture(hash, 'expiry')
  }
  const controller = await session.read(
    3,
    'Residents.Controller',
    'Option<(H256,u64)>',
    session.encode('u64', 1),
    2,
  )
  assert.deepEqual(controller, [session.owner, 3])
  record({ kind: 'expired', due, controller })
}
const run = async (ctx) => {
  const { api, alice, operator, solara } = ctx
  const id = (pair) => u8aToHex(pair.publicKey)
  const session = await deploy(ctx, programs, {
    charter: [id(alice), [id(operator), id(solara)]],
  })
  if (stack) {
    session.stackProbe = true
    for (const i of [3, 4]) {
      const { codeId } = programs.get(i)
      const meta = (await api.query.gearProgram.codeMetadataStorage(codeId)).unwrap().toJSON()
      assert.equal(meta.stackEnd, 1)
    }
  }
  const actors = [...programs].map(([role, { pkg, codeId }]) => ({
    pkg,
    codeId,
    address: session.address(role),
  }))
  const capture = async (hash, action) => {
    const snapshot = await readPages(api, hash, actors)
    record({ kind: 'pages', action, ...snapshot })
  }
  await capture(await session.at(), 'ready')
  const execute = session.costs.execute
  const offers = []
  session.history = history
  session.costs.execute = (tx, pair, action, details, progress) =>
    execute(tx, pair, action, details, {
      included: progress?.included,
      async verify(row) {
        if (action === 'Residents.Handover' && row.value > 0n)
          offers.push(Number(row.gearHeight.toString()))
        await progress?.verify(row)
        await capture(row.hash, action)
      },
    })
  session.captureRound = async (blocks) => {
    for (const { hash } of blocks) await capture(hash, 'round')
  }
  const c = await game(ctx, session)
  if (history) {
    await commute(ctx, {
      costs: session.costs,
      program: session.address(4),
      owner: session.owner,
      encode: session.encode,
      c,
      foundation: true,
      afterTransfer: true,
    })
    if (stack) {
      const at = await session.at()
      const snapshot = await readPages(api, at, actors)
      record({ kind: 'checkpoint', ...snapshot })
      return { actors, offers, snapshot, owner: session.owner, c }
    }
    await expirations(ctx, session, offers, capture)
  }
}
async function restart(ctx, { actors, offers, snapshot, owner, c }) {
  const { api, ws } = ctx
  const at = async () => (await api.rpc.chain.getFinalizedHead()).toHex()
  assert.deepEqual(await readPages(api, snapshot.at, actors), snapshot)
  const head = await at()
  const current = await readPages(api, head, actors)
  assert.deepEqual(current.programs, snapshot.programs)
  const encode = (type, value) => u8aToHex(api.createType(type, value).toU8a()).slice(2)
  const read = async (i, key, type, args, service) =>
    query(
      { api, ws, owner, program: actors[i].address },
      programs.get(i).headers[key] + args,
      await at(),
      type,
      0,
      service,
    )
  const position = () =>
    read(
      4,
      'WorldMobility.Position',
      'Option<(u64,u64,u32,Option<(H256,u128)>)>',
      encode('u64', 1),
      8,
    )
  const restored = await position()
  assert.deepEqual(restored.slice(0, 2), [c, 107])
  assert.deepEqual(restored[3], [owner, 204])
  record({ kind: 'restored', ...current, position: restored })
  await expirations(ctx, { at, read, encode, owner }, offers, async (hash, action) => {
    record({ kind: 'pages', action, ...(await readPages(api, hash, actors)) })
  })
  assert.deepEqual(await position(), restored)
  record({ kind: 'postExpiry', position: restored })
}
const trace = (data) => process.stderr.write(data)
if (stack) await withRestart(run, restart, trace)
else await withProjectNode(run, 0, trace)
