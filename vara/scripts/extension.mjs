// v21 only. onDev checks the loopback node, chain type and genesis hash.
// No deployment file or default program is read or modified.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { randomBytes } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import { blake2AsHex, blake2AsU8a } from '@polkadot/util-crypto'
import { u8aToHex } from '@polkadot/util'
import { onDev, submit } from './chain.mjs'
import { query } from '../dist/registry.js'

const cwd = resolve('contracts/legacy/extension')
if (existsSync('.local/cargo/bin/cargo')) {
  process.env.CARGO_HOME = resolve('.local/cargo')
  process.env.RUSTUP_HOME = resolve('.local/rustup')
  process.env.PATH = resolve('.local/cargo/bin') + ':' + process.env.PATH
}
const cargo = (...args) => execFileSync('cargo', [...args, '--locked'], { cwd, encoding: 'utf8' })
cargo('build', '--target', 'wasm32v1-none', '--release')
const headers = Object.fromEntries(
  cargo('run', '--example', 'headers')
    .trim()
    .split('\n')
    .map((line) => line.split(' ')),
)
const wasm = readFileSync(
  resolve(
    process.env.CARGO_TARGET_DIR || cwd + '/target',
    'wasm32v1-none/release/world_extension.wasm',
  ),
)

await onDev(async ({ api, ws, alice, aurora: bob, solara: charlie, operator: dave }) => {
  const address = (pair) => u8aToHex(pair.publicKey)
  const owner = address(alice)
  const funding = []
  for (const signer of [bob, charlie, dave]) {
    const { data } = await api.query.system.account(signer.address)
    if (data.free.toBigInt() < 10n * 10n ** 12n)
      funding.push(api.tx.balances.transferKeepAlive(signer.address, 20n * 10n ** 12n))
  }
  if (funding.length) await submit(api.tx.utility.batchAll(funding), alice)
  const salt = randomBytes(32)
  const network = api.genesisHash.toHex()
  const program = blake2AsHex(
    Buffer.concat([Buffer.from('program_from_user'), blake2AsU8a(wasm), salt]),
  )
  const raw = (type, data) => api.createType(type, data).toU8a()
  const encode = (type, data) => u8aToHex(raw(type, data)).slice(2)
  const head = async () => (await api.rpc.chain.getFinalizedHead()).toHex()
  const read = async (payload, type) =>
    query({ api, ws, program, owner }, payload, await head(), type)
  const send = async (signer, ...payloads) => {
    const calls = payloads.map((payload) =>
      api.tx.gear.sendMessage(program, payload, 15000000000, 0, true),
    )
    const events = await submit(api.tx.utility.batchAll(calls), signer)
    assert.equal(events.filter((e) => e.method === 'MessageQueued').length, calls.length)
  }
  const actors = [address(charlie), address(dave)]
  const init =
    headers.New +
    encode('(H256,u32,[H256;2],[H256;2])', [network, 1, actors, [owner, address(bob)]])
  const events = await submit(
    api.tx.gear.uploadProgram(u8aToHex(wasm), u8aToHex(salt), init, 50000000000, 0, true),
    alice,
  )
  assert(events.some((e) => e.method === 'MessageQueued' && e.data[2].toHex() === program))
  console.log('Isolated extension', program, 'code', blake2AsHex(wasm))
  const resident = [1, 1],
    org = [9, 1]
  const kind = '(u32,u32)',
    holder = '(u32,u64)',
    item = '(u64,u64)'
  const entry = (k) =>
    read(headers.Definition + encode(kind, k), 'Option<((u8,u64,H256,u64),u64,u64)>')
  const definition = (n) => entry([3, n])
  const stock = (n) =>
    read(headers.Balance + encode('((u32,u64),u32)', [resident, n]), '(u64,u64,u128,u128)')
  const old = await Promise.all([definition(0), definition(1), stock(0), stock(1)])
  assert.deepEqual(
    old.map((x) => (x[0] instanceof Array ? x[1] : x[0])),
    [20, 10, 20, 10],
  )
  const proposal = (id, change) => encode('(u64,u32,u32)', [id, 1, 0xffffffff]) + change
  const approve = (role, p) => headers.Approve + (role ? '01' : '00') + p
  const append = (id, k, mode, limit) =>
    proposal(
      id,
      '00' +
        encode('((u32,u32),u8,u64,H256,u64)', [k, mode, 1, blake2AsHex('fixture' + id), limit]),
    )
  const animal = [10, 1],
    tool = [11, 1]
  const add = [append(1, animal, 2, 1), append(2, tool, 3, 2)]
  const both = async (proposals) => {
    await send(charlie, ...proposals.map((p) => approve(0, p)))
    await send(dave, ...proposals.map((p) => approve(1, p)))
  }
  await both(add)
  const grant = (id, who, recipe, cap) =>
    proposal(
      id,
      '01' +
        encode('(u64,H256,H256,H256,H256,u32,u32)', [
          id,
          address(who),
          blake2AsHex('DEV code'),
          blake2AsHex('DEV interface'),
          blake2AsHex('DEV config'),
          1,
          1,
        ]) +
        recipe +
        encode('u64', cap),
    )
  const capture = '00' + encode(kind, animal)
  const make = '02' + encode('(u32,u64,(u32,u32),u64)', [1, 3, tool, 2])
  await both([
    grant(3, charlie, capture, 1),
    grant(4, dave, capture, 1),
    grant(5, charlie, make, 2),
  ])
  const key = (h, n) => encode('((u32,u64),u64)', [h, n])
  const reserve = (h, n, g, source = null) =>
    headers.Reserve + key(h, n) + encode('(u64,u64,Option<((u64,u64),u64)>)', [1, g, source])
  const settle = (h, n) => headers.Settle + key(h, n)
  const entity = (id) =>
    read(
      headers.Item + encode(item, id),
      'Option<((u32,u32),((u32,u64),u64),(u32,u64),u64,u32,u32)>',
    )
  await send(alice, reserve(resident, 1, 3))
  assert.deepEqual((await entry(animal)).slice(1), [0, 1])
  assert.equal(await read(reserve(org, 1, 4), 'bool'), false)
  await send(bob, reserve(org, 1, 4))
  await send(charlie, settle(resident, 1), settle(resident, 1))
  await send(dave, settle(org, 1))
  const animalBefore = await entity([3, 1])
  assert.deepEqual(animalBefore?.[2], resident)
  assert.equal(await entity([4, 1]), null)
  assert.deepEqual((await entry(animal)).slice(1), [1, 0])
  console.log('Shared capture cap held. Birth height', animalBefore[4])
  const milk = append(6, [3, 2], 1, 8)
  const scope = raw('(H256,H256,u32,[H256;2],[u32;2])', [network, program, 1, actors, [1, 1]])
  const digest = blake2AsHex(
    Buffer.concat([Buffer.from('MyAIWorld/Extension/v21'), scope, Buffer.from(milk, 'hex')]),
  )
  assert.equal(await read(headers.Digest + milk, 'H256'), digest)
  await send(charlie, approve(0, milk), approve(1, milk))
  await send(dave, approve(1, append(6, [3, 2], 1, 9)))
  assert.equal(await definition(2), null)
  await send(dave, approve(1, milk))
  assert.equal((await definition(2))[0][3], 8)
  assert.deepEqual(await Promise.all([definition(0), definition(1), stock(0), stock(1)]), old)
  assert.deepEqual(await entity([3, 1]), animalBefore)
  const produce = '01' + encode('((u32,u32),u32,u64)', [animal, 2, 4])
  await both([grant(7, charlie, produce, 8)])
  // Wait for one completed production interval, including time spent above.
  for (let i = 0; i < 45; i++) {
    const ok = await read(reserve(resident, 2, 7, [[3, 1], 1]), 'bool')
    if (ok) break
    await wait(1000)
  }
  await send(alice, reserve(resident, 2, 7, [[3, 1], 1]))
  await send(charlie, settle(resident, 2), settle(resident, 2))
  assert.deepEqual(await stock(2), [4, 0, 0, 0])
  await send(alice, reserve(resident, 3, 5), reserve(resident, 3, 5))
  assert.deepEqual(await stock(1), [7, 3, 0, 0])
  await send(charlie, settle(resident, 3), settle(resident, 3))
  assert.deepEqual(await stock(1), [7, 0, 3, 0])
  const retire =
    headers.Retire + encode('(' + holder + ',u64,' + item + ',u64)', [resident, 1, [5, 1], 1])
  await send(alice, retire, retire, reserve(resident, 4, 5))
  assert.deepEqual(await stock(1), [6, 3, 3, 2])
  await both([proposal(8, '02' + encode('u64', 5))])
  await send(
    charlie,
    settle(resident, 4),
    headers.Release + key(resident, 4),
    headers.Release + key(resident, 4),
  )
  assert.equal(await entity([5, 2]), null)
  assert.deepEqual(await stock(1), [9, 0, 3, 2])
  assert.deepEqual(await definition(1), old[1])
  const transfer =
    headers.Transfer +
    encode('((u32,u64),u64,(u64,u64),u64,(u32,u64))', [resident, 1, [3, 1], 1, org])
  await send(alice, transfer, transfer)
  assert.deepEqual((await entity([3, 1])).slice(2, 4), [org, 2])
  // Rotate the two test controllers independently. The old signer can
  // no longer claim production even if it knows the new control version.
  const rotate = (h, to) => headers.Rotate + encode('((u32,u64),u64,H256)', [h, 1, address(to)])
  await send(bob, rotate(org, dave))
  await send(alice, rotate(resident, charlie))
  for (const [h, signer] of [
    [org, dave],
    [resident, charlie],
  ]) {
    assert.deepEqual(await read(headers.Control + encode(holder, h), 'Option<(H256,u64)>'), [
      address(signer),
      2,
    ])
  }
  assert.deepEqual((await entity([3, 1])).slice(2, 4), [org, 2])
  const claim =
    headers.Reserve + key(org, 2) + encode('(u64,u64,Option<((u64,u64),u64)>)', [2, 7, [[3, 1], 2]])
  const canClaim = async (signer) =>
    query({ api, ws, program, owner: address(signer) }, claim, await head(), 'bool')
  assert.equal(await canClaim(bob), false)
  assert.equal(await canClaim(dave), true)
  assert.deepEqual(await stock(2), [4, 0, 0, 0])
  console.log('v21 verified', await head(), 'milk', await stock(2), 'ore', await stock(1))
})
