// Exercise the two real Gear actors one message boundary at a time.
// Intentionally withhold acknowledgements. There is no privileged fault-injection API.
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { blake2AsHex, blake2AsU8a } from '@polkadot/util-crypto'
import { u8aToHex } from '@polkadot/util'
import { withProjectNode } from './project-node.mjs'
import { meter, record } from './measure.mjs'
import { unit, query } from '../dist/registry.js'

const target = resolve('contracts/target')
const env = {
  ...process.env,
  CARGO_TARGET_DIR: target,
  CARGO_HOME: resolve('.local/cargo'),
  RUSTUP_HOME: resolve('.local/rustup'),
  PATH: resolve('.local/cargo/bin') + ':' + process.env.PATH,
  CARGO_NET_OFFLINE: 'true',
}
const salt = randomBytes(32)
function build(pkg, name) {
  const cargo = (cmd, ...args) =>
    execFileSync('cargo', [cmd, '--locked', '--features', 'rehearsal', ...args], {
      env,
      cwd: 'contracts/' + pkg,
      encoding: 'utf8',
    })
  cargo('test', '--lib')
  cargo('build', '--release', '--target', 'wasm32v1-none')
  const text = cargo('run', '--example', 'headers')
  const headers = Object.fromEntries(
    [...text.matchAll(/(\w+): '(0x[\da-f]{32})'/g)].map((m) => [m[1], m[2]]),
  )
  const wasm = readFileSync(target + '/wasm32v1-none/release/world_' + name + '.wasm')
  const id = blake2AsHex(Buffer.concat([Buffer.from('program_from_user'), blake2AsU8a(wasm), salt]))
  return { wasm, id, headers }
}
const issuer = build('resident', 'resident')
const targetActor = build('world', 'map')
await withProjectNode(async (ctx) => {
  const { api, ws, alice, aurora } = ctx
  const owner = u8aToHex(alice.publicKey)
  const other = u8aToHex(aurora.publicKey)
  const world = blake2AsHex(salt)
  const { id: a, headers: h } = issuer
  const { id: b, headers: g } = targetActor
  const { execute, upload } = await meter(ctx, 'obligations')
  const encode = (type, value) => u8aToHex(api.createType(type, value).toU8a()).slice(2)
  const args = (...parts) => parts.map((t) => t.slice(2)).join('')
  await upload([a, issuer.wasm, h.New + args(world, b, g.Receive, other, g.Permit)], alice, salt)
  await upload([b, targetActor.wasm, g.New + args(world, a, h.Confirm, h.Closed)], alice, salt)
  const head = async () => (await api.rpc.chain.getFinalizedHead()).toHex()
  const read = async (program, payload, type) =>
    query({ api, ws, owner, program }, payload, await head(), type)
  const key = (n) => encode('(H256,u128)', [owner, n])
  const state = (n) => read(a, h.Status + key(n), 'Option<(u8,bool)>')
  const inbox = (n) => read(b, g.Status + key(n), '(Option<u8>,u64)')
  const control = () => read(a, h.Control, '(H256,u64,bool,bool)')
  const balance = async (addr) =>
    (await (await api.at(await head())).query.system.account(addr)).data.free.toBigInt()
  const call = (id, payload, value = 0n) =>
    api.tx.gear.sendMessage(id, payload, 15000000000, value, true)
  const relay = (n) => call(a, h.Relay + key(n))
  const reply = (n) => call(b, g.Relay + key(n))
  const pay = (n) => call(a, h.Pay + key(n))
  const rotate = (to) => call(a, h.Rotate + to.slice(2))
  const batch = (label, pair, ...tx) => execute(api.tx.utility.batchAll(tx), pair, label)
  const terms = (epoch, action, until) =>
    encode('(u8,u64,u64,u32,u32,u128)', [action, 1, epoch, 1, until, unit])
  const digest = blake2AsHex('reserved site')
  const start = (n, epoch, action = 1, until = 500) =>
    call(a, h.Begin + encode('u128', n) + terms(epoch, action, until) + digest.slice(2), unit)
  const usage = () => read(b, g.Usage, '(u64,u32,u32)')
  const consume = (index) =>
    call(b, g.Consume + encode('(u64,u64,u64,u8,u32)', [1, 1, 1, 1, index]))
  const issue = (close) => call(a, h.Issue + encode('bool', close))
  await batch('grant', alice, issue(false))
  assert.deepEqual(await usage(), [1, 8, 0])
  await batch('local', alice, consume(1))
  assert.deepEqual(await usage(), [1, 8, 1])
  await batch('reissue', aurora, call(a, h.Resend), consume(2))
  assert.deepEqual(await usage(), [1, 8, 1])
  await batch('exhaust', alice, ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map(consume), rotate(other))
  assert.deepEqual(await usage(), [1, 8, 8])
  assert.deepEqual(await control(), [owner, 1, false, false])
  await batch('close', alice, issue(true))
  assert.deepEqual(await usage(), [2, 0, 0])
  await batch('missing-ack', alice, rotate(other), consume(2))
  assert.deepEqual(await control(), [owner, 1, false, false])
  await batch('barrier', aurora, call(b, g.Acknowledge))
  await batch('single-begin', alice, start(10, 1, 3))
  await batch('single-prepare', alice, relay(10))
  await batch('single-confirm', aurora, reply(10))
  await batch('single-commit', aurora, relay(10))
  await batch('single-applied', aurora, reply(10))
  await batch('single-pay', alice, pay(10))
  assert.deepEqual(await state(10), [4, true])
  assert.deepEqual(await inbox(10), [4, 1])
  const forged = key(1) + args(world, a, b) + encode('u32', 1) + terms(1, 1, 500) + digest.slice(2)
  await batch(
    'prepare',
    alice,
    start(1, 1),
    start(2, 1),
    relay(1),
    relay(1),
    rotate(other),
    call(a, h.Confirm + forged + '04'),
    call(b, g.Receive + forged + '02'),
  )
  assert.deepEqual(await control(), [owner, 1, false, true])
  assert.deepEqual(await state(1), [1, false])
  assert.equal(await state(2), null)
  assert.deepEqual(await inbox(1), [1, 1])
  await batch('acknowledge', aurora, reply(1), reply(1))
  assert.deepEqual(await state(1), [2, false])
  await batch('commit', alice, relay(1), relay(1), pay(1))
  assert.deepEqual(await inbox(1), [4, 2])
  assert.deepEqual(await state(1), [2, false])
  await batch('recover', aurora, reply(1), reply(1))
  assert.deepEqual(await state(1), [4, false])
  const opening = await balance(other)
  await batch('credit', alice, pay(1), pay(1), rotate(other))
  assert.equal((await balance(other)) - opening, unit)
  assert.deepEqual(await state(1), [4, true])
  assert.deepEqual(await control(), [other, 2, false, false])
  await batch('return', aurora, rotate(owner))
  assert.deepEqual(await control(), [owner, 3, false, false])
  await batch('stop', alice, start(2, 1), start(3, 3, 2), relay(3), call(a, h.Stop))
  assert.equal(await state(2), null)
  assert.deepEqual(await inbox(3), [1, 2])
  await batch('cancel', aurora, reply(3))
  assert.deepEqual(await state(3), [3, false])
  await batch('tombstone', aurora, relay(3), relay(3), pay(3))
  assert.deepEqual(await inbox(3), [5, 2])
  assert.deepEqual(await control(), [owner, 3, true, true])
  await batch('abort', aurora, reply(3))
  const payer = await balance(owner)
  await batch('refund', aurora, pay(3), pay(3))
  assert.equal((await balance(owner)) - payer, unit)
  assert.deepEqual(await state(3), [5, true])
  assert.deepEqual(await control(), [owner, 3, true, false])
  record({ kind: 'checked', world, issuer: a, target: b, issued: 2, refunded: 1 })
})
