// Public DEV signers only. Nothing in this module accepts a mnemonic or a remote endpoint.
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
import { existsSync, readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs'
import { blake2AsHex, createKeyMulti, encodeAddress, sortAddresses } from '@polkadot/util-crypto'
import { u8aToHex } from '@polkadot/util'
import { projectOrigin, projectAccount } from '../dist/genesisDeployment.js'
import { VARA_LOCAL } from '@myaiworld/vara'
import { submit } from './chain.mjs'
import { varaAddress } from '../dist/identity.js'
import { unit } from '../dist/registry.js'

export const DELAY = 30
const weight = { refTime: 10000000000n, proofSize: 500000 }
export function account(group) {
  assert.equal(group.length, 3)
  const keys = group.map((p) => u8aToHex(p.publicKey))
  assert.equal(new Set(keys).size, 3)
  return u8aToHex(createKeyMulti(keys, 2))
}

export function members(keyring, role, generation = 0) {
  assert(['finance', 'veto'].includes(role))
  assert(Number.isSafeInteger(generation) && generation >= 0)
  return [1, 2, 3].map((i) =>
    keyring.addFromUri('//WorldDev//' + role + '//' + generation + '//' + i),
  )
}

export async function finalized(api) {
  const hash = await api.rpc.chain.getFinalizedHead()
  const block = await api.rpc.chain.getHeader(hash)
  return { view: await api.at(hash), height: block.number.toNumber() }
}

function checkResult(api, result) {
  if (result.isOk) return
  const err = result.asErr
  if (err.isModule) {
    const { section, name } = api.registry.findMetaError(err.asModule)
    throw Error(section + '.' + name)
  }
  throw Error(err.toString())
}

export async function dispatch(api, tx, pair) {
  const events = await submit(tx, pair)
  for (const { section, method, data } of events) {
    if (section === 'multisig' && method === 'MultisigExecuted') checkResult(api, data.at(-1))
    if (section === 'proxy' && method === 'ProxyExecuted') checkResult(api, data[0])
    if (section === 'utility' && method === 'BatchInterrupted') throw Error('Batch interrupted')
  }
  return events
}

// A single invocation produces at most one approval. Re-read the timepoint after finality.
export async function approve(api, group, member, call) {
  const signer = group[member - 1]
  assert(signer, 'Select signer 1, 2 or 3')
  const { view } = await finalized(api)
  const pending = await view.query.multisig.multisigs(account(group), call.method.hash)
  const prior = pending.unwrapOr(null)
  assert(!prior?.approvals.some((key) => key.eq(signer.publicKey)), 'Duplicate approval')
  const others = sortAddresses(
    group.filter((p) => p !== signer).map((p) => p.address),
    137,
  )
  const tx = api.tx.multisig.asMulti(2, others, prior?.when ?? null, call.method, weight)
  const events = await dispatch(api, tx, signer)
  const completed = events.some((e) => e.method === 'MultisigExecuted')
  assert(completed || events.some((e) => e.method === 'NewMultisig'))
  return { events, completed }
}

export const partialApprovals = async (view, group) =>
  (await view.query.multisig.multisigs.entries(group)).map(([key, data]) => {
    const { when, depositor, approvals } = data.unwrap()
    return {
      outerHash: key.args[1].toHex(),
      when: when.toJSON(),
      depositor: encodeAddress(depositor.toHex(), 137),
      approvedBy: approvals.map((k) => encodeAddress(k.toHex(), 137)),
    }
  })

// A returning multisig has the same address. Its old records can outlive
// its proxy rights. Check all principals, not just this project's Pure Proxy.
export async function checkIncomingGroup(view, group) {
  const delegate = account(group)
  const [[pending], approvals] = await Promise.all([
    view.query.proxy.announcements(delegate),
    view.query.multisig.multisigs.entries(delegate),
  ])
  assert.equal(pending.length, 0, 'Incoming group has outstanding announcements')
  assert.equal(approvals.length, 0, 'Incoming group has unfinished multisig approvals')
}

export async function cancelApproval(api, group, member, outerHash) {
  const { view } = await finalized(api)
  const signer = group[member - 1]
  assert(signer, 'Select signer 1, 2 or 3')
  const partial = (await view.query.multisig.multisigs(account(group), outerHash)).unwrapOr(null)
  assert(partial?.depositor.eq(signer.publicKey), 'No pending approval from this depositor')
  const others = sortAddresses(
    group.filter((k) => k !== signer).map((k) => k.address),
    137,
  )
  await dispatch(api, api.tx.multisig.cancelAsMulti(2, others, partial.when, outerHash), signer)
}

// Only for bootstrapping an empty account and for isolated tests.
export async function quorum(api, group, tx) {
  const { view } = await finalized(api)
  const prior = (await view.query.multisig.multisigs(account(group), tx.method.hash)).unwrapOr(null)
  for (let i = 0; i < 3; i++) {
    if (prior?.approvals.some((key) => key.eq(group[i].publicKey))) continue
    const { events, completed } = await approve(api, group, i + 1, tx)
    if (completed) return events
  }
  throw Error('Missing multisig confirmation')
}

export async function announcements(view, pure, finance) {
  const [items] = await view.query.proxy.announcements(finance)
  return items
    .filter((a) => a.real.eq(pure))
    .map((a) => ({
      hash: a.callHash.toHex(),
      height: a.height.toNumber(),
      ready: a.height.toNumber() + DELAY,
    }))
}

export async function executeWhenReady(api, payer, pure, finance, call) {
  for (let n = 0; n < 180; n++) {
    const { view, height } = await finalized(api)
    const item = (await announcements(view, pure, finance)).find(
      (a) => a.hash === call.method.hash.toHex(),
    )
    assert(item, 'Missing or vetoed announcement')
    if (height >= item.ready)
      return dispatch(api, api.tx.proxy.proxyAnnounced(finance, pure, 'Any', call.method), payer)
    await wait(2000)
  }
  throw Error('Delay has not elapsed')
}

export function checkPolicy(rows, finance, veto, bootstrap = false) {
  assert.notEqual(finance, veto)
  assert.equal(rows.length, bootstrap ? 1 : 2, 'Unexpected number of proxies')
  const match = (delegate, role, delay) =>
    rows.some(
      (r) =>
        r.delegate.toHex() === delegate &&
        r.proxyType.toString() === role &&
        r.delay.toNumber() === delay,
    )
  assert(match(finance, 'Any', DELAY), 'Missing delayed finance multisig')
  if (!bootstrap) assert(match(veto, 'CancelProxy', 0), 'Missing independent veto multisig')
}

// The pure address commits to the creator, not the current delegate.
export function checkOrigin(api, { pure, creator: creatorId, block, index }) {
  // Recompute pallet_proxy's pure_account from the original creation event.
  const type = api.tx.proxy.createPure.meta.args[0].type.toString()
  const entropy = api.createType('([u8;16],AccountId32,u32,u32,' + type + ',u16)', [
    Buffer.from('modlpy/proxy____'),
    creatorId,
    block,
    index,
    'Any',
    0,
  ])
  assert.equal(blake2AsHex(entropy.toU8a()), pure, 'Invalid pure account derivation')
}

export async function creationProof(api, events, creator) {
  const created = events.find((e) => e.section === 'proxy' && e.method === 'PureCreated')
  assert(created && created.data[1].eq(creator))
  const pure = created.data[0].toHex()
  let index
  const tip = await finalized(api)
  let block = tip.height
  while (block >= 0 && block > tip.height - 10) {
    const at = await api.at(await api.rpc.chain.getBlockHash(block))
    const log = await at.query.system.events()
    const record = log.find(
      ({ event, phase }) =>
        phase.isApplyExtrinsic &&
        event.section === 'proxy' &&
        event.method === 'PureCreated' &&
        event.data[0].eq(pure) &&
        event.data[1].eq(creator),
    )
    if (record) {
      index = record.phase.asApplyExtrinsic.toNumber()
      break
    }
    block--
  }
  assert(index !== undefined, 'PureCreated not found')
  const proof = { pure, creator, block, index }
  checkOrigin(api, proof)
  return proof
}

export async function verify(ctx, control, bootstrap = false) {
  const { api, keyring } = ctx
  assert.equal(api.genesisHash.toHex(), VARA_LOCAL)
  assert.equal((await api.rpc.system.chainType()).toString(), 'Development')
  const { pure, creator, finance, veto } = control
  const creatorId = account(members(keyring, 'finance'))
  assert.equal(creator, creatorId)
  checkOrigin(api, control)
  const operators = members(keyring, 'finance', finance)
  const guardians = members(keyring, 'veto', veto)
  assert.equal(
    new Set([...operators, ...guardians].map((k) => k.address)).size,
    6,
    'Overlapping signer groups',
  )
  const m = account(operators),
    g = account(guardians)
  const { view, height } = await finalized(api)
  const [rows] = await view.query.proxy.proxies(pure)
  checkPolicy(rows, m, g, bootstrap)
  return { pure, finance: m, veto: g, height, view }
}

export async function fund(ctx, groups, pure) {
  // Only pay DEV deposits to deterministic test groups or the newly created pure account.
  const { api, alice } = ctx
  const allocations = groups.flatMap((g) => [
    ...g.map((k) => [k.address, 2000n]),
    [account(g), 3000n],
  ])
  if (pure) allocations.push([pure, 1000n])
  const transfers = []
  for (const [addr, units] of allocations) {
    const free = (await api.query.system.account(addr)).data.free.toBigInt()
    if (free < units * unit)
      transfers.push(api.tx.balances.transferKeepAlive(addr, units * unit - free + unit))
  }
  if (transfers.length) await dispatch(api, api.tx.utility.batchAll(transfers), alice)
}

export function save(path, control) {
  writeFileSync(path + '.tmp', JSON.stringify(control, null, 2) + '\n')
  renameSync(path + '.tmp', path)
}

export async function statePath(api, scope = 'project') {
  assert(['test', 'project', 'capacity'].includes(scope))
  const first = await api.rpc.chain.getBlockHash(1)
  assert(!first.isEmpty, 'Wait for the first block')
  return fileURLToPath(
    new URL('../.local/' + scope + '-' + first.toHex() + '.json', import.meta.url),
  )
}
// Creation proof is public and immutable. A lost local cursor can be rebuilt by
// matching the actual delegates, never by registering a second empty account.
export async function activeControl(ctx) {
  const { api, keyring } = ctx
  const path = await statePath(api)
  const control = {
    pure: projectAccount,
    creator: account(members(keyring, 'finance')),
    ...projectOrigin,
  }
  const [rows] = await (await finalized(api)).view.query.proxy.proxies(projectAccount)
  let cache
  try {
    cache = JSON.parse(readFileSync(path, 'utf8'))
  } catch {
    // Rotation hints are disposable. Recover from the finalized proxy delegates.
  }
  for (const [role, kind] of [
    ['finance', 'Any'],
    ['veto', 'CancelProxy'],
  ]) {
    const row = rows.find((r) => r.proxyType.toString() === kind)
    assert(row, 'No ' + kind + ' delegate on the configured account')
    const hint = cache?.[role]
    const cached = Number.isSafeInteger(hint) && hint >= 0 ? hint : 0
    const matches = (n) => row.delegate.eq(account(members(keyring, role, n)))
    let generation = cached
    if (!matches(cached)) {
      generation = 0
      while (generation < 64 && !matches(generation)) generation++
      assert(generation < 64, 'Unrecognized delegate. Check the public rotation manifest.')
    }
    control[role] = generation
  }
  await verify(ctx, control)
  return { control, path }
}

// Opt-in smoke worlds only. Do not update the fixed two-group deployment cache.
export async function setupSolo(ctx) {
  const { api, alice } = ctx
  assert.equal(api.genesisHash.toHex(), VARA_LOCAL)
  assert.equal((await api.rpc.system.chainType()).toString(), 'Development')
  const creator = u8aToHex(alice.publicKey)
  const events = await dispatch(api, api.tx.proxy.createPure('Any', DELAY, 0), alice)
  const control = await creationProof(api, events, creator)
  await fund(ctx, [], control.pure)
  const { view } = await finalized(api)
  const [rows] = await view.query.proxy.proxies(control.pure)
  checkPolicy(rows, creator, null, true)
  return { control }
}

export async function setup(ctx, scope = 'project') {
  const { api, keyring, alice } = ctx
  assert.equal(api.genesisHash.toHex(), VARA_LOCAL)
  assert.equal((await api.rpc.system.chainType()).toString(), 'Development')
  const path = await statePath(api, scope)
  mkdirSync(new URL('../.local/', import.meta.url), { recursive: true })
  let control = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : undefined
  const finance = members(keyring, 'finance'),
    veto = members(keyring, 'veto')
  const m = account(finance),
    g = account(veto)
  const { proxy } = api.tx
  if (!control) {
    await fund(ctx, [finance, veto])
    const events = await quorum(api, finance, proxy.createPure('Any', DELAY, 0))
    const { pure, block, index } = await creationProof(api, events, m)
    control = { pure, creator: m, block, index, finance: 0, veto: 0, initializing: true }
    save(path, control)
    console.log('Created DEV Pure Proxy', pure, block, index)
  }
  if (control.initializing) {
    const { pure } = control
    const [rows] = await api.query.proxy.proxies(pure)
    if (rows.length === 1) {
      await verify(ctx, control, true)
      await fund(ctx, [], pure)
      const add = proxy.addProxy(g, 'CancelProxy', 0)
      const current = await announcements((await finalized(api)).view, pure, m)
      if (!current.some((i) => i.hash === add.method.hash.toHex())) {
        await quorum(api, finance, proxy.announce(pure, add.method.hash))
      }
      console.log('Waiting for delayed veto assignment', DELAY, 'blocks')
      await executeWhenReady(api, alice, pure, m, add)
    }
    await verify(ctx, control)
    delete control.initializing
    save(path, control)
  }
  await verify(ctx, control)
  return { control, path }
}

export function payment(api, recipient, amount) {
  assert(
    /^[1-9][0-9]{0,38}$/.test(amount) && BigInt(amount) < 2n ** 128n,
    'Positive integer base units required',
  )
  const to = api.createType('AccountId32', varaAddress(recipient))
  assert(!to.isEmpty, 'Invalid destination')
  return api.tx.balances.transferKeepAlive(to.toHex(), BigInt(amount))
}

export function rotate(ctx, control, role) {
  assert(['finance', 'veto'].includes(role))
  const { api, keyring } = ctx
  const group = members(keyring, role, control[role] + 1)
  const old = account(members(keyring, role, control[role]))
  const permissions = role === 'finance' ? ['Any', DELAY] : ['CancelProxy', 0]
  const call = api.tx.utility.batchAll([
    api.tx.proxy.addProxy(account(group), ...permissions),
    api.tx.proxy.removeProxy(old, ...permissions),
  ])
  return { call, group, next: { ...control, [role]: control[role] + 1 } }
}
export function reject(api, pure, finance, hash) {
  assert(/^0x[a-f0-9]{64}$/.test(hash), 'Invalid call hash')
  const proxy = api.tx.proxy
  return proxy.proxy(pure, 'CancelProxy', proxy.rejectAnnouncement(finance, hash).method)
}
