// Disposable DEV chain only. This test never connects to the project's node on port 9944.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { setTimeout as sleep } from 'node:timers/promises'
import { rmSync } from 'node:fs'
import { installGear } from '../node/gear.mjs'
import { ApiPromise, Keyring, WsProvider } from '@polkadot/api'
import {
  setup,
  verify,
  account,
  members,
  fund,
  quorum,
  approve,
  partialApprovals,
  cancelApproval,
  dispatch,
  announcements,
  finalized,
  executeWhenReady,
  payment,
  rotate,
  reject,
  save,
} from './project-control.mjs'
import { unit } from '../dist/registry.js'

const child = spawn(
  installGear(),
  [
    '--dev',
    '--tmp',
    '--reserved-only',
    '--no-mdns',
    '--no-prometheus',
    '--no-telemetry',
    '--rpc-methods',
    'Safe',
    '--listen-addr',
    '/ip4/127.0.0.1/tcp/0',
    '--rpc-port',
    '0',
    '-linfo',
  ],
  { stdio: ['ignore', 'ignore', 'pipe'] },
)
let api, manifest
const stop = () => child.kill('SIGINT')
process.once('exit', stop)
try {
  const port = await new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(Error('No temporary RPC server')), 30000)
    child.once('error', reject)
    child.once('exit', () => {
      clearTimeout(timeout)
      reject(Error('Test node exited'))
    })
    let output = ''
    child.stderr.on('data', (data) => {
      output = (output + data).slice(-4096)
      const match = output.match(/Running JSON-RPC server: addr=127[.]0[.]0[.]1:(\d+)/)
      if (match) {
        clearTimeout(timeout)
        resolve(match[1])
      }
    })
  })
  api = await ApiPromise.create({
    provider: new WsProvider('ws://127.0.0.1:' + port),
    noInitWarn: true,
    throwOnConnect: true,
  })
  while ((await finalized(api)).height < 1) await sleep(1000)
  const keyring = new Keyring({ type: 'sr25519' })
  const alice = keyring.addFromUri('//Alice')
  const ctx = { api, keyring, alice }
  const { control, path } = await setup(ctx, 'test')
  manifest = path
  const { pure, finance } = await verify(ctx, control)
  const senders = members(keyring, 'finance', control.finance)
  const guardians = members(keyring, 'veto', control.veto)
  const { call: rotation, group, next } = rotate(ctx, control, 'finance')
  const receiver = keyring.addFromUri('//ProjectTestRecipient')
  const balance = async () =>
    (await (await finalized(api)).view.query.system.account(receiver.address)).data.free.toBigInt()
  const initial = await balance()
  const pay = payment(api, receiver.address, String(2n * unit))
  const denied = payment(api, receiver.address, String(3n * unit))
  const { proxy, utility } = api.tx
  const announce = (tx) => proxy.announce(pure, tx.method.hash)
  const direct = (tx) => proxy.proxy(pure, 'Any', tx.method)
  await fund(ctx, [group])
  await assert.rejects(dispatch(api, direct(pay), senders[0]), /NotProxy/)
  await assert.rejects(
    quorum(api, guardians, proxy.proxy(pure, 'CancelProxy', pay.method)),
    /CallFiltered/,
  )
  await assert.rejects(quorum(api, senders, direct(pay)), /Unannounced/)
  assert.equal(await balance(), initial)
  console.log('PASS no direct signer, veto spending or delay bypass')
  const pending = async () => announcements((await finalized(api)).view, pure, finance)
  const tx = utility.batchAll([announce(denied), announce(pay), announce(rotation)])
  const partial = () => finalized(api).then(({ view }) => partialApprovals(view, finance))
  const outer = tx.method.hash.toHex()
  await approve(api, senders, 2, tx)
  assert.equal((await partial())[0].outerHash, outer)
  await assert.rejects(cancelApproval(api, senders, 1, outer), /depositor/)
  await cancelApproval(api, senders, 2, outer)
  assert.equal((await partial()).length, 0)
  console.log('PASS only the depositor can cancel a partial approval')
  const first = await approve(api, senders, 1, tx)
  assert(!first.completed)
  await assert.rejects(approve(api, senders, 1, tx), /Duplicate/)
  assert.equal((await pending()).length, 0)
  assert((await approve(api, senders, 3, tx)).completed)
  assert.equal((await pending()).length, 3)
  const execute = (tx) => proxy.proxyAnnounced(finance, pure, 'Any', tx.method)
  await assert.rejects(dispatch(api, execute(pay), alice), /Unannounced/)
  const veto = reject(api, pure, finance, denied.method.hash.toHex())
  assert(!(await approve(api, guardians, 2, veto)).completed)
  assert.equal((await pending()).length, 3)
  assert((await approve(api, guardians, 3, veto)).completed)
  assert.equal((await pending()).length, 2)
  console.log('PASS 2/3 finance, early execution rejected, 2/3 independent veto')
  await executeWhenReady(api, alice, pure, finance, pay)
  assert.equal(await balance(), initial + 2n * unit)
  await assert.rejects(dispatch(api, execute(denied), alice), /Unannounced/)
  await assert.rejects(dispatch(api, execute(pay), alice), /Unannounced/)
  console.log('PASS delayed payment, no replay and no execution after veto')
  await executeWhenReady(api, alice, pure, finance, rotation)
  const after = await verify(ctx, next)
  assert.equal(after.finance, account(group))
  assert.equal(after.pure, pure)
  save(path, next)
  await assert.rejects(quorum(api, senders, announce(pay)), /NotProxy/)
  await quorum(api, group, announce(pay))
  assert.equal((await announcements((await finalized(api)).view, pure, after.finance)).length, 1)
  await quorum(api, guardians, reject(api, pure, after.finance, pay.method.hash.toHex()))
  console.log('PASS rotation, original quorum blocked, new group authorized, veto retained')
} finally {
  stop()
  await api?.disconnect()
  if (manifest) rmSync(manifest, { force: true })
}
