// Conformance fixture for BC-0401. All accounts and the node are disposable.
import assert from 'node:assert/strict'
import { u8aToHex } from '@polkadot/util'
import { withProjectNode } from './project-node.mjs'
import {
  DELAY,
  account,
  announcements,
  approve,
  checkPolicy,
  creationProof,
  dispatch,
  executeWhenReady,
  finalized,
  fund,
  members,
  partialApprovals,
  quorum,
  reject,
} from './project-control.mjs'

await withProjectNode(async (ctx) => {
  const { api, alice, keyring } = ctx
  const { proxy, system, utility } = api.tx
  const abc = members(keyring, 'finance')
  const [a, b] = abc
  const [d] = members(keyring, 'finance', 1)
  const abd = [a, b, d]
  const guardians = members(keyring, 'veto')
  const single = u8aToHex(a.publicKey)
  const first = account(abc),
    second = account(abd),
    veto = account(guardians)
  assert.equal(new Set([single, first, second, veto]).size, 4)
  await fund(ctx, [abc, guardians])
  await fund(ctx, [abd])
  const created = await dispatch(api, proxy.createPure('Any', DELAY, 0), a)
  const proof = await creationProof(api, created, single)
  const { pure } = proof
  await fund(ctx, [], pure)
  console.log(
    'DEV',
    api.runtimeVersion.specName.toString(),
    api.runtimeVersion.specVersion.toNumber(),
    proof,
  )
  async function snapshot(label) {
    const { height, view } = await finalized(api)
    const [rows, deposit] = await view.query.proxy.proxies(pure)
    const { free, reserved } = (await view.query.system.account(pure)).data
    const total = free.toBigInt() + reserved.toBigInt()
    console.log(label, {
      height,
      proxies: rows.toJSON(),
      deposit: deposit.toString(),
      free: free.toString(),
      reserved: reserved.toString(),
    })
    return { rows, total, view, height }
  }
  const start = await snapshot('A')
  checkPolicy(start.rows, single, veto, true)
  const announce = (call) => proxy.announce(pure, call.method.hash)
  const pending = async (delegate) => announcements((await finalized(api)).view, pure, delegate)
  const marker = system.remark('0x0401')
  const swap = (from, to) => [
    proxy.addProxy(to, 'Any', DELAY),
    proxy.removeProxy(from, 'Any', DELAY),
  ]
  // The target members have not signed an acceptance. Observe what the runtime records.
  const expand = utility.batchAll([...swap(single, first), proxy.addProxy(veto, 'CancelProxy', 0)])
  await dispatch(api, announce(expand), a)
  const [scheduled] = await pending(single)
  assert.equal(scheduled.hash, expand.method.hash.toHex())
  console.log('EXPAND', scheduled)
  await assert.rejects(
    dispatch(api, proxy.proxyAnnounced(single, pure, 'Any', expand.method), alice),
    /Unannounced/,
  )
  await executeWhenReady(api, alice, pure, single, expand)
  const joined = await snapshot('ABC')
  assert(joined.height >= scheduled.ready)
  checkPolicy(joined.rows, first, veto)
  assert.equal(joined.total, start.total)
  assert.equal((await pending(single)).length, 0)
  console.log('PASS incumbent approved expansion without candidate signatures')
  await assert.rejects(dispatch(api, announce(marker), a), /NotProxy/)

  // Retain a harmless announcement and one incomplete multisig for a retirement check.
  const replace = utility.batchAll(swap(first, second))
  const changes = utility.batchAll([announce(marker), announce(replace)])
  assert(!(await approve(api, abc, 1, changes)).completed)
  assert.equal((await pending(first)).length, 0)
  assert((await approve(api, abc, 2, changes)).completed)
  const queued = await pending(first)
  assert.equal(queued.length, 2)
  console.log('REPLACE', queued)
  const partial = announce(system.remark('0x0402'))
  assert(!(await approve(api, abc, 3, partial)).completed)
  await executeWhenReady(api, alice, pure, first, replace)
  const changed = await snapshot('ABD')
  checkPolicy(changed.rows, second, veto)
  assert.equal(changed.total, start.total)
  console.log('PASS A and B replaced C with D without C or D signing the change')
  const old = await announcements(changed.view, pure, first)
  const unfinished = await partialApprovals(changed.view, first)
  console.log('RETIRED', { announcements: old, partial: unfinished })
  assert.equal(old.length, 1)
  assert.equal(old[0].hash, marker.method.hash.toHex())
  assert.equal(unfinished.length, 1)
  assert.equal(unfinished[0].outerHash, partial.method.hash.toHex())
  await assert.rejects(
    dispatch(api, proxy.proxyAnnounced(first, pure, 'Any', marker.method), alice),
    /NotProxy/,
  )
  await assert.rejects(quorum(api, abc, announce(marker)), /NotProxy/)
  console.log('PASS retired group inactive while removed; outstanding records are not cleared')

  // Record configuration checks separately. Nested atomic batches may be filtered
  // even when an individual management call is permitted.
  const remove = proxy.removeProxy(veto, 'CancelProxy', 0)
  await quorum(api, abd, announce(remove))
  const rejectRemoval = reject(api, pure, second, remove.method.hash.toHex())
  assert(!(await approve(api, guardians, 1, rejectRemoval)).completed)
  assert.equal((await pending(second)).length, 1)
  assert((await approve(api, guardians, 2, rejectRemoval)).completed)
  assert.equal((await pending(second)).length, 0)
  checkPolicy((await snapshot('retained veto')).rows, second, veto)
  console.log('PASS veto group rejected its own removal')
  const restore = utility.batchAll(swap(second, first))
  const extra = proxy.addProxy(single, 'Any', 0)
  const nested = utility.batchAll([remove, utility.batchAll([extra])])
  const cases = [nested, remove, extra]
  await quorum(api, abd, utility.batchAll([...cases, restore].map(announce)))
  const planned = await pending(second)
  assert.equal(planned.length, cases.length + 1)
  console.log('POLICY', planned)
  for (const action of cases) {
    const label = action === nested ? 'nested' : action === remove ? 'veto' : 'immediate'
    const before = await snapshot('before ' + label)
    let filtered = false
    try {
      await executeWhenReady(api, alice, pure, second, action)
    } catch (error) {
      if (error.message !== 'system.CallFiltered') throw error
      filtered = true
    }
    const after = await snapshot('after ' + label)
    assert.equal(after.total, start.total)
    if (filtered) {
      assert.equal(after.rows.toHex(), before.rows.toHex())
      console.log('FILTERED', label)
      continue
    }
    const supervised = after.rows.some((row) => row.delegate.eq(veto))
    const immediate = after.rows.some((row) => row.delegate.eq(single) && row.delay.isZero())
    if (action !== extra) assert(!supervised)
    if (action !== remove) assert(immediate)
    assert.throws(() => checkPolicy(after.rows, second, veto))
    console.log('NATIVE', label, { supervised, immediate })
    if (action === nested) break
  }
  const removed = await snapshot('after policy changes')
  assert(!removed.rows.some((row) => row.delegate.eq(veto)))
  await assert.rejects(
    quorum(api, guardians, reject(api, pure, second, restore.method.hash.toHex())),
    /NotProxy/,
  )
  console.log('PASS removed veto has no authority')
  // Disposable account only. Observe storage without executing stale calls.
  await executeWhenReady(api, alice, pure, second, restore)
  const restored = await snapshot('reconstituted ABC')
  assert(restored.rows.some((row) => row.delegate.eq(first)))
  assert(!restored.rows.some((row) => row.delegate.eq(second)))
  assert.equal(restored.total, start.total)
  const retained = await announcements(restored.view, pure, first)
  const approvals = await partialApprovals(restored.view, first)
  assert.deepEqual(retained, old)
  assert.deepEqual(approvals, unfinished)
  console.log('RETAINED after reconstitution', retained.length, approvals.length)
  console.log('Conformance evidence only. No production authorization.')
})
