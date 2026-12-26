// Isolated DEV deployments. Use reviewed contract artifacts, never the browser ABI.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import { u8aToHex } from '@polkadot/util'
import { blake2AsHex } from '@polkadot/util-crypto'
import { query } from '../dist/registry.js'
import { onDev } from './chain.mjs'
import { setup, verify, save, members } from './project-control.mjs'
import { programs } from './foundation-build.mjs'
import { checkMetadata } from './foundation-abi.mjs'
import { deploy, gamePrograms } from './foundation-deploy.mjs'
import reviewed from './foundation-contracts.json' with { type: 'json' }

const rule =
  '(u32,u32,H256,H256,(u128,u128,u128,u128,u128),(u16,u16,u16,u16,u16),(u32,u32,u32,u32,u32))'
const zero = '0x' + '00'.repeat(32)
const original = [
  1,
  0,
  zero,
  zero,
  [1e10, 1e12, 1e12, 1e12, 1e8],
  [10000, 5000, 5000, 5000, 10000],
  [200, 8, 600, 5, 120],
]

export function artifacts() {
  const builds = new Map()
  for (const [role, [pkg, file, , flags]] of programs.entries()) {
    const name = flags ? file : 'world_' + file
    const suffix = [3, 4, 5, 7, 9].includes(role) ? '.opt.wasm' : '.wasm'
    const code = readFileSync('contracts/target/wasm32v1-none/release/' + name + suffix)
    builds.set(role, {
      ...reviewed[role],
      role,
      pkg,
      code,
      codeId: blake2AsHex(code),
      bytes: code.length,
    })
  }
  checkMetadata(builds)
  return builds
}

async function inspect(ctx, pin, at, expected = original, pending = null, windows = [5, 120]) {
  const { api, ws, alice } = ctx
  const view = await api.at(at)
  const owner = u8aToHex(alice.publicKey)
  const read = (i, name, type, params = '') => {
    const { headers, services } = reviewed[i]
    const service = services.indexOf(name.split('.')[0])
    assert(service > 0 && headers[name])
    return query(
      { api, ws, owner, program: pin.peers[i] },
      headers[name] + params,
      at,
      type,
      0,
      service,
    )
  }
  for (const [i, codeId] of pin.codes.entries()) {
    assert.equal(codeId, reviewed[i].codeId)
    const active = (await view.query.gearProgram.programStorage(pin.peers[i])).toJSON()?.active
    assert.equal(active?.codeId, codeId)
    assert.equal(active.state.initialized, null)
  }
  for (const role of [3, 4, 5]) {
    const byId = (id) =>
      read(
        role,
        'Settlement.RuleByVersion',
        'Option<' + rule + '>',
        u8aToHex(api.createType('u32', id).toU8a()).slice(2),
      )
    const status = await read(role, 'Settlement.RuleStatus', '(' + rule + ',Option<u32>)')
    assert.deepEqual(status, [expected, pending])
    assert.deepEqual(await byId(1), original)
    assert.deepEqual(await byId(expected[0]), expected)
    assert.equal(await byId(0), null)
    assert.equal(await byId(4294967295), null)
  }
  assert.deepEqual(await read(6, 'Conversation.Windows', '(u32,u32)'), windows)
  console.log('Verified rules', at, expected[0], pending, windows)
}

const sample = {
  prices: [0, 1e12, 2e12, 1e12, 2e8],
  burns: [10000, 0, 10000, 5000, 10000],
  windows: [220, 9, 600, 7, 150],
}

async function transition(ctx, session, pin) {
  const { api } = ctx
  const height = async (hash) =>
    Number((await (await api.at(hash)).query.gear.blockNumber()).toString())
  const first = await session.at()
  const start = (await height(first)) + session.spec[8][6] + 10
  const { prices, burns, windows } = sample
  const proposal = pin.block
  const args = session.encode(
    '(H256,u32,u32,(u128,u128,u128,u128,u128),(u16,u16,u16,u16,u16),(u32,u32,u32,u32,u32))',
    [proposal, 1, start, prices, burns, windows],
  )
  await session.batch(
    'rule-test',
    session.call(7, 'Governance.ScheduleWorldRules', args, 0, 165000000000),
  )
  return verifyTransition(ctx, pin, first, start)
}

// Finality notifications may advance by several blocks at once.
export async function verifyTransition(ctx, pin, first, start) {
  const { api, ws } = ctx
  const proposal = pin.block
  const { prices, burns, windows } = sample
  const height = async (hash) =>
    Number((await (await api.at(hash)).query.gear.blockNumber()).toString())
  let tip = await api.rpc.chain.getFinalizedHead()
  for (let i = 0; i < 150 && (await height(tip)) < start + 1; i++) {
    await wait(1000)
    tip = await api.rpc.chain.getFinalizedHead()
  }
  const blocks = new Map()
  let current = tip
  for (let i = 0; i < 1024; i++) {
    const h = await height(current)
    if (h < start - 1) break
    if (h <= start + 1) blocks.set(h, current.toHex())
    if (h === start - 1) break
    current = (await api.rpc.chain.getHeader(current)).parentHash
  }
  for (const h of [start - 1, start, start + 1])
    assert(blocks.has(h), 'missing finalized block ' + h)
  const [next] = await query(
    { api, ws, owner: pin.root.charter.founder, program: pin.peers[4] },
    reviewed[4].headers['Settlement.RuleStatus'],
    blocks.get(start),
    '(' + rule + ',Option<u32>)',
    0,
    reviewed[4].services.indexOf('Settlement'),
  )
  assert.notEqual(next[3], zero)
  assert.deepEqual(next, [2, start, proposal, next[3], prices, burns, windows])
  for (const h of [start - 1, start, start + 1])
    await inspect(
      ctx,
      pin,
      blocks.get(h),
      h < start ? original : next,
      h < start ? start : null,
      windows.slice(3),
    )
  await inspect(ctx, pin, first)
  return { first, start, next, blocks: [start - 1, start, start + 1].map((h) => blocks.get(h)) }
}

async function release(ctx, council, builds) {
  const { api, alice, operator, solara, keyring } = ctx
  const id = (p) => u8aToHex(p.publicKey)
  const first = (await api.rpc.chain.getBlockHash(1)).toHex()
  assert.notEqual(first, zero)
  const path = '.local/release-' + first + '.json'
  assert(!existsSync(path), 'Existing deployment. Inspect its journal before continuing.')
  const { control } = await setup(ctx, 'test')
  const { pure } = await verify(ctx, control)
  const charter = council ? [id(alice), [id(operator), id(solara)]] : null
  const selected = council ? builds : gamePrograms(builds)
  const nonce = u8aToHex(randomBytes(32))
  save(path, { first, nonce, pure, charter })
  const session = await deploy(ctx, selected, {
    charter,
    [council ? 'rehearsal' : 'persistent']: { nonce, project: pure },
  })
  const pin = {
    network: api.genesisHash.toHex(),
    block: first,
    abi: 29,
    deployment: 29,
    root: {
      address: session.address(0),
      code: builds.get(0).codeId,
      origin: u8aToHex(session.salt),
      project: pure,
    },
    codes: [...selected.values()].map((p) => p.codeId),
    birth: session.address(3),
  }
  if (council) {
    pin.root.charter = {
      founder: id(alice),
      committee: charter[1],
      bond: [session.address(8), builds.get(8).codeId],
    }
    pin.control = { pure, creator: control.creator, block: control.block, index: control.index }
    pin.manifest = blake2AsHex('M004/Workshop/1')
    pin.workshopCode = builds.get(9).codeId
    pin.groups = ['finance', 'veto'].flatMap((role) =>
      [0, 1].map((offset) => members(keyring, role, control[role] + offset).map(id)),
    )
  }
  const at = await session.at()
  const evidence = { first, nonce, at, pin, peers: session.start[2], abiHash: session.abi }
  save(path, evidence)
  const target = { ...pin, peers: evidence.peers }
  await inspect(ctx, target, at)
  if (council) evidence.transition = await transition(ctx, session, target)
  save(path, { ...evidence, verified: true })
  console.log('Verified DEV deployment', path)
}

if (import.meta.main) {
  const mode = process.argv[2]
  assert(process.argv.length === 3 && ['game', 'council'].includes(mode))
  const builds = artifacts()
  await onDev((ctx) => release(ctx, mode === 'council', builds), mode === 'game' ? 19945 : 19946)
}
