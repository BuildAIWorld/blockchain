import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
import { u8aToHex } from '@polkadot/util'
import { blake2AsHex } from '@polkadot/util-crypto'
import {
  governanceHeaders as h,
  officeHeaders as o,
  reviewHeaders,
} from '../dist/worldRegistryHeaders.js'

import { query } from '../dist/registry.js'

export function scenario(ctx) {
  const {
    api,
    world,
    call,
    group,
    get,
    alice,
    operator,
    solara,
    manifest,
    bond,
    encode,
    proposal,
  } = ctx
  const addr = (pair) => u8aToHex(pair.publicKey)
  const height = async () => (await api.query.gear.blockNumber()).toNumber()
  async function until(target) {
    for (let i = 0; i < 240; i++) {
      if ((await height()) >= target) return
      await wait(1100)
    }
    throw Error('Height timeout ' + target)
  }
  const tx = (method, type, values) =>
    call(world, h[method] + (type ? encode(type, values) : ''), 0n, 65000000000)
  const read = (method, type, args = '') => get(world, h[method] + args, type, 5)
  const mandate = () => read('Mandate', 'Option<(H256,[H256;2],H256,H256,u32,u8,u32,H256,u32)>')
  const motion = (id) =>
    read(
      'Motion',
      'Option<(u8,H256,u32,u8,u32,u32,Option<H256>,Vec<H256>,Vec<(u64,H256,u64,u32)>,u32)>',
      id.slice(2),
    )
  async function propose(pair, action) {
    const [seq] = await read('Latest', 'Option<(u64,H256)>')
    await group(pair, tx('Propose', '(u8,H256,u64)', [action, manifest, 0]))
    const [n, id] = await read('Latest', 'Option<(u64,H256)>')
    assert.equal(n, seq + 1)
    const [stored, body] = await get(
      world,
      reviewHeaders.Preimage + encode('u64', n),
      'Option<(H256,Vec<u8>)>',
      6,
    )
    const [, , , reviewer, epoch, stage] = await mandate()
    const [, , , , end] = await motion(id)
    const salt = blake2AsHex(
      Buffer.concat([
        Buffer.from('MAW/Issuer/v1'),
        Buffer.from(ctx.program.slice(2) + encode('u32', 1), 'hex'),
      ]),
    )
    const bytes = Buffer.concat([
      Buffer.from('MAW/Gov/v2'),
      Buffer.from(
        encode(
          '((H256,H256,H256),u64,u8,H256,(H256,H256,H256,(u32,u32,u32),[u64;2],u64,bool,bool),(u32,u32),(H256,u32),H256,u32,u8,u32,u32,u32,u32)',
          [
            [api.genesisHash.toHex(), ctx.program, world],
            n,
            action,
            manifest,
            [blake2AsHex(ctx.code), salt, ctx.shop, [10, 1, 1], [2, 0], 2, false, false],
            [1, 1],
            [addr(operator), 1],
            reviewer,
            epoch,
            stage,
            end - 100,
            end,
            6,
            16,
          ],
        ),
        'hex',
      ),
    ])
    assert.equal(u8aToHex(bytes), body)
    assert.equal(blake2AsHex(bytes), id)
    assert.equal(stored, id)
    return id
  }
  const approve = (id, mask) => tx('Approve', '(H256,u8)', [id, mask])
  const execute = (id) => tx('Execute', 'H256', id)
  let grant
  async function admit() {
    assert.deepEqual((await mandate()).slice(2, 6), [bond, addr(operator), 1, 1])
    grant = await propose(operator, 1)
    await group(alice, approve(grant, 3), execute(grant))
    assert.equal((await motion(grant))[6], null)
    await group(operator, approve(grant, 3), execute(grant))
    assert.equal(await proposal(), null)
    const m = await motion(grant)
    assert.equal(m[6], addr(operator))
    assert.deepEqual(m[7], [addr(operator)])
    assert.ok(m[5] > 0)
    console.log('PASS explicit founder charter, two approvals, premature execution rejected')
  }
  async function executeGrant() {
    await until((await motion(grant))[5])
    await group(alice, execute(grant), execute(grant))
    assert.equal((await proposal())[2], ctx.shop)
    assert.ok((await motion(grant))[9] > 0)
  }
  return {
    ...ctx,
    addr,
    approve,
    execute,
    tx,
    propose,
    mandate,
    motion,
    read,
    height,
    until,
    admit,
    executeGrant,
  }
}

// All extrinsics in this fixture are signed by the creator. Other public
// addresses are only appointment targets and do not sign their own grants.
export async function checkSolo({
  api,
  reg,
  root,
  call,
  batch,
  head,
  encode,
  owner,
  emptyAddress,
  manifest,
  target,
  alternate,
}) {
  const read = async (payload, type, route = 7) =>
    query({ ...reg, program: root.address }, payload, await head(), type, 0, route)
  const current = (role) =>
    read(o.Current + encode('u8', role), 'Option<(H256,u32,Option<u64>,u64)>')
  const change = (id) =>
    read(o.Change + encode('u64', id), 'Option<(u8,H256,H256,u32,bool,u32,u32,u8,u32)>')
  const send = (method, type, args) =>
    call(root.address, method + encode(type, args), 0n, 65000000000)
  const schedule = (role, to, resign = false) =>
    send(o.Schedule, '(u8,H256,u32,bool)', [role, to, 1, resign])
  const finish = (role, id, cancel = false) => send(o.Finish, '(u8,u64,bool)', [role, id, cancel])
  const mandate = () => read(h.Mandate, 'Option<(H256,[H256;2],H256,H256,u32,u8,u32,H256,u32)>', 5)
  const initial = await mandate()
  assert.deepEqual(initial.slice(0, 2), [owner, [emptyAddress, emptyAddress]])
  for (const role of [1, 2]) assert.deepEqual(await current(role), [owner, 1, null, 0])
  assert.equal(await current(3), null)
  console.log('PASS 1/1 genesis, vacant seats, no safety delegate', root.address, root.project)
  await batch(
    send(h.Propose, '(u8,H256,u64)', [1, manifest, 0]),
    schedule(2, target, true),
    schedule(2, alternate),
    finish(2, 1),
  )
  assert.deepEqual(await current(2), [owner, 1, 1, 1])
  const [seq, id] = await read(h.Latest, 'Option<(u64,H256)>', 5)
  assert.equal(seq, 1)
  const record = await change(1)
  assert.deepEqual(record.slice(0, 5), [2, owner, target, 1, true])
  assert.equal(record[6] - record[5], 94)
  await batch(
    send(h.Approve, '(H256,u8)', [id, 3]),
    finish(2, 1, true),
    schedule(2, target, true),
    schedule(1, alternate),
  )
  assert.equal((await change(1))[7], 2)
  assert.deepEqual(await current(2), [owner, 1, 2, 3])
  const motion = () =>
    read(
      h.Motion + id.slice(2),
      'Option<(u8,H256,u32,u8,u32,u32,Option<H256>,Vec<H256>,Vec<(u64,H256,u64,u32)>,u32)>',
      5,
    )
  assert.equal((await motion())[6], owner)
  const ready = Math.max((await change(2))[5], (await change(3))[5], (await motion())[5])
  for (let i = 0; (await api.query.gear.blockNumber()).toNumber() < ready; i++) {
    assert(i < 60, 'Notice timeout')
    await wait(1000)
  }
  await batch(finish(2, 2), finish(1, 3), send(h.Execute, 'H256', id), finish(2, 2))
  assert.deepEqual(await current(2), [target, 2, null, 3])
  assert.deepEqual(await current(1), [alternate, 2, null, 3])
  assert.equal((await change(2))[7], 1)
  assert.equal((await change(3))[7], 1)
  assert.equal((await motion())[9], 0)
  assert.equal((await mandate())[0], owner)
  console.log(
    'PASS cancellation, competing targets, notice, resignation, independent rotation and stale grant',
  )
}
