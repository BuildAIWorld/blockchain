// Each signing command uses exactly one public DEV signer. No private keys or arbitrary calls.
import assert from 'node:assert/strict'
import { u8aToHex } from '@polkadot/util'
import { encodeAddress } from '@polkadot/util-crypto'
import { onDev } from './chain.mjs'
import {
  DELAY,
  activeControl,
  checkIncomingGroup,
  account,
  announcements,
  partialApprovals,
  cancelApproval,
  approve,
  dispatch,
  fund,
  members,
  payment,
  reject,
  rotate,
  save,
  verify,
} from './project-control.mjs'
import { deploymentVersion, projectAccount, wildernessProgram } from '../dist/genesisDeployment.js'
import { interfaces } from '../dist/protocol.js'
import { amount, query } from '../dist/registry.js'

const [op = 'status', ...args] = process.argv.slice(2)
const address = (key) => encodeAddress(key, 137)
await onDev(async (ctx) => {
  const { api, keyring, alice, ws } = ctx
  const { path, control } = await activeControl(ctx)
  const { pure } = control
  assert.equal(pure, projectAccount)
  if (op === 'watch') {
    // No contract RPC in the incident path. Fail loudly on a changed proxy policy.
    let last = ''
    for (;;) {
      const { view, height, finance, veto } = await verify(ctx, control)
      const snapshot = {
        pending: await announcements(view, pure, finance),
        finance: await partialApprovals(view, finance),
        veto: await partialApprovals(view, veto),
      }
      const state = JSON.stringify(snapshot)
      if (state !== last) {
        console.log(JSON.stringify({ height, pure, ...snapshot }))
        last = state
      }
      for (const item of snapshot.pending)
        console.error(
          'ALERT',
          item.hash,
          'blocks until execution',
          Math.max(0, item.ready - height),
        )
      await new Promise((resolve) => setTimeout(resolve, 3000))
    }
  }
  const { finance, veto, view, height } = await verify(ctx, control)
  const pending = await announcements(view, pure, finance)
  const signers = (role) => members(keyring, role, control[role])
  if (op === 'status') {
    const wallet = await view.query.system.account(pure)
    const group = (role) => ({
      address: address(account(signers(role))),
      generation: control[role],
      members: signers(role).map((k) => address(k.publicKey)),
    })
    console.log(
      JSON.stringify(
        {
          network: 'DEV',
          world: wildernessProgram,
          pure: address(pure),
          height,
          free: amount(wallet.data.free.toBigInt()),
          reserved: amount(wallet.data.reserved.toBigInt()),
          threshold: '2/3',
          delayBlocks: DELAY,
          finance: group('finance'),
          veto: group('veto'),
          pending,
          partial: {
            finance: await partialApprovals(view, finance),
            veto: await partialApprovals(view, veto),
          },
        },
        null,
        2,
      ),
    )
    return
  }
  if (op === 'cancel') {
    const [role, id, outerHash] = args
    assert(
      args.length === 3 &&
        ['finance', 'veto'].includes(role) &&
        /^[123]$/.test(id) &&
        /^0x[a-f0-9]{64}$/.test(outerHash),
      'Use cancel <finance|veto> <depositor number> <outer hash>',
    )
    await cancelApproval(api, signers(role), Number(id), outerHash)
    return console.log('Partial approval cancelled')
  }
  if (op === 'inspect') {
    const [bytes] = args
    assert(args.length === 1 && /^0x([0-9a-fA-F]{2})+$/.test(bytes), 'Expected SCALE call bytes')
    const call = api.createType('Call', bytes)
    assert.equal(call.toHex(), bytes.toLowerCase())
    const hash = call.hash.toHex()
    console.log(
      JSON.stringify(
        {
          hash,
          decoded: call.toHuman(),
          announcement: pending.find((a) => a.hash === hash) ?? null,
        },
        null,
        2,
      ),
    )
    return
  }
  const vetoing = op === 'veto'
  const member = Number(args[0])
  if (vetoing) {
    assert.equal(args.length, 2)
    const hash = args[1]
    assert(
      pending.some((a) => a.hash === hash),
      'No matching announcement',
    )
    const { completed } = await approve(
      api,
      signers('veto'),
      member,
      reject(api, pure, finance, hash),
    )
    if (completed)
      assert(
        !(await announcements((await verify(ctx, control)).view, pure, finance)).some(
          (a) => a.hash === hash,
        ),
      )
    return console.log(completed ? 'Veto confirmed' : 'First veto approval recorded')
  }
  assert(
    ['plan', 'approve', 'execute'].includes(op),
    'Expected status, watch, plan, approve, execute, veto, cancel or inspect',
  )
  // Require a functioning game and a matching recipient for outgoing funds only.
  const head = await api.rpc.chain.getFinalizedHead()
  const config = await query(
    { api, ws, program: wildernessProgram, owner: u8aToHex(alice.publicKey) },
    interfaces(deploymentVersion).calls.Config,
    head.toHex(),
    '(u32,u64,Vec<u64>,u128,u128,u32,u32,u8,H256)',
  )
  assert.equal(config[8], pure, 'World recipient mismatch')
  if (op === 'approve') args.shift()
  const expected = op === 'plan' ? undefined : args.shift()
  const [action, target, value] = args
  const rotation = action === 'rotate' ? rotate(ctx, control, target) : undefined
  assert(
    rotation ? args.length === 2 : action === 'pay' && args.length === 3,
    'Use pay <Vara address> <base units> or rotate <finance|veto>',
  )
  if (rotation) await checkIncomingGroup(view, rotation.group)
  const call = rotation?.call ?? payment(api, target, value)
  const hash = call.method.hash.toHex()
  const item = pending.find((a) => a.hash === hash)
  console.log(
    JSON.stringify(
      {
        pure: address(pure),
        height,
        hash,
        preimage: call.method.toHex(),
        decoded: call.method.toHuman(),
        ready: item?.ready,
      },
      null,
      2,
    ),
  )
  if (op === 'plan') return
  assert.equal(expected, hash, 'Review the current call hash with plan')
  const { proxy } = api.tx
  if (op === 'approve') {
    assert(!item, 'Already announced')
    const { completed } = await approve(api, signers('finance'), member, proxy.announce(pure, hash))
    if (completed)
      assert(
        (await announcements((await verify(ctx, control)).view, pure, finance)).some(
          (a) => a.hash === hash,
        ),
      )
    return console.log(
      completed ? 'Announced. Delay has started.' : 'First finance approval recorded',
    )
  }
  assert(item && height >= item.ready, 'Not announced, vetoed or delay still active')
  if (rotation) {
    await fund(ctx, [rotation.group])
    const latest = await verify(ctx, control)
    await checkIncomingGroup(latest.view, rotation.group)
  }
  await dispatch(api, proxy.proxyAnnounced(finance, pure, 'Any', call.method), alice)
  await verify(ctx, rotation?.next ?? control)
  if (rotation) save(path, rotation.next)
  console.log('Execution finalized')
})
