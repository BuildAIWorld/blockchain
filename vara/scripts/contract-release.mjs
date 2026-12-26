// ABI 30 only. One persistent DEV node and one resumable release journal.
import { onDev, submit } from './chain.mjs'
import previous from './game-dev-v29.json' with { type: 'json' }
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import { u8aToHex } from '@polkadot/util'
import { blake2AsHex } from '@polkadot/util-crypto'
import { query } from '../dist/registry.js'
import { setup, verify, save, members } from './project-control.mjs'
import { programs } from './foundation-build.mjs'
import { checkMetadata } from './foundation-abi.mjs'
import { deploy } from './foundation-deploy.mjs'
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

export const recordType = '(u32,u32,u32,H256,(u8,u8,u8,u8))'
export const usageType =
  '((u8,u8,u8,u8),' + recordType + ',Option<' + recordType + '>,' + recordType + ',u8,u8)'
export const hard = [20, 64, 8, 8]
export const journalPath = '.local/release-30-' + previous.block + '.json'

export function reader({ api, ws, alice }, peers) {
  const owner = u8aToHex(alice.publicKey)
  const encode = (type, value) => u8aToHex(api.createType(type, value).toU8a()).slice(2)
  const at = async () => (await api.rpc.chain.getFinalizedHead()).toHex()
  const height = async (hash) =>
    Number((await (await api.at(hash)).query.gear.blockNumber()).toString())
  const read = async (role, key, type, params = '', hash) => {
    const { headers, services } = reviewed[role]
    const service = services.indexOf(key.split('.')[0])
    assert(service > 0 && headers[key] && peers[role])
    return query(
      { api, ws, owner, program: peers[role] },
      headers[key] + params,
      hash ?? (await at()),
      type,
      0,
      service,
    )
  }
  return {
    at,
    height,
    encode,
    read,
    usage: (hash) => read(4, 'WorldExploration.Usage', usageType, '', hash),
  }
}

export async function verifyChange(ctx, peers, parent, start, values) {
  const { at, height, usage, read, encode } = reader(ctx, peers)
  let tip = await at()
  for (let i = 0; i < 180 && (await height(tip)) < start + 1; i++) {
    await wait(1000)
    tip = await at()
  }
  const blocks = []
  for (let i = 0; i < 512 && blocks.length < 3; i++) {
    const h = await height(tip)
    if (h < start - 1) break
    if (h === start + 1 - blocks.length) blocks.unshift(tip)
    tip = (await ctx.api.rpc.chain.getHeader(tip)).parentHash.toHex()
  }
  assert.equal(blocks.length, 3)
  const [bounds, before, next] = await usage(blocks[0])
  assert.deepEqual(bounds, hard)
  assert.equal(before[0], parent)
  assert(next && next[1] > 0 && next[1] + 12 <= start && next[3] !== zero)
  assert.deepEqual(next, [parent + 1, next[1], start, next[3], values])
  for (const hash of blocks.slice(1)) {
    assert.deepEqual(await usage(hash), [hard, next, null, next, 0, 0])
    for (const row of [before, next])
      assert.deepEqual(
        await read(
          4,
          'WorldExploration.Version',
          'Option<' + recordType + '>',
          encode('u32', row[0]),
          hash,
        ),
        row,
      )
  }
  return { blocks, before, next }
}

async function transition(ctx, journal) {
  const { api, alice } = ctx
  const { peers } = journal
  const { at, height, read, usage, encode } = reader(ctx, peers)
  journal.transitions ??= []
  for (const [parent, values] of [
    [1, [10, 32, 4, 4]],
    [2, hard],
  ]) {
    if (journal.transitions.length >= parent) continue
    const hash = await at()
    const [bounds, current, pending] = await usage(hash)
    assert.deepEqual(bounds, hard)
    let start
    if (current[0] === parent && !pending) {
      start = (await height(hash)) + 25
      const payload =
        reviewed[7].headers['Governance.UpdateLimits'] +
        encode('(u32,u32,(u8,u8,u8,u8))', [parent, start, values])
      console.log('Scheduling', parent + 1, start, values)
      await submit(api.tx.gear.sendMessage(peers[7], payload, 60000000000, 0, true), alice)
    } else {
      const next = await read(
        4,
        'WorldExploration.Version',
        'Option<' + recordType + '>',
        encode('u32', parent + 1),
      )
      assert.deepEqual(next?.[4], values)
      start = next[2]
    }
    journal.transitions.push(await verifyChange(ctx, peers, parent, start, values))
    save(journalPath, journal)
  }
}

export async function release(ctx) {
  const builds = artifacts()
  const { api, alice, operator, solara, keyring } = ctx
  const first = (await api.rpc.chain.getBlockHash(1)).toHex()
  assert.equal(first, previous.block)
  const id = (p) => u8aToHex(p.publicKey)
  const charter = [id(alice), [id(operator), id(solara)]]
  const { control } = await setup(ctx, 'capacity')
  const { pure } = await verify(ctx, control)
  assert.notEqual(pure, previous.root.project)
  const codes = [...builds.values()].map((p) => p.codeId)
  const journal = existsSync(journalPath)
    ? JSON.parse(readFileSync(journalPath, 'utf8'))
    : { first, nonce: u8aToHex(randomBytes(32)), pure, charter, codes }
  assert.deepEqual(
    [journal.first, journal.pure, journal.charter, journal.codes],
    [first, pure, charter, codes],
  )
  if (journal.verified) return console.log('Already verified', journalPath)
  const { nonce } = journal
  if (!journal.pin) {
    save(journalPath, journal)
    const session = await deploy(ctx, builds, { charter, persistent: { nonce, project: pure } })
    const pin = {
      network: api.genesisHash.toHex(),
      block: first,
      abi: 30,
      deployment: 30,
      root: {
        address: session.address(0),
        code: codes[0],
        origin: u8aToHex(session.salt),
        project: pure,
        charter: {
          founder: id(alice),
          committee: charter[1],
          bond: [session.address(8), codes[8]],
        },
      },
      codes,
      birth: session.address(3),
      control: { pure, creator: control.creator, block: control.block, index: control.index },
      manifest: blake2AsHex('M004/Workshop/1'),
      workshopCode: codes[9],
      groups: ['finance', 'veto'].flatMap((role) =>
        [0, 1].map((offset) => members(keyring, role, control[role] + offset).map(id)),
      ),
    }
    Object.assign(journal, {
      at: await session.at(),
      pin,
      peers: session.start[2],
      abiHash: session.abi,
    })
    save(journalPath, journal)
  }
  const { pin, peers, at } = journal
  assert.deepEqual(pin.codes, codes)
  await inspect(ctx, { ...pin, peers }, at)
  const initial = [1, 0, 0, zero, hard]
  assert.deepEqual(await reader(ctx, peers).usage(at), [hard, initial, null, initial, 0, 0])
  await transition(ctx, journal)
  save(journalPath, { ...journal, verified: true })
  console.log('Verified DEV deployment', journalPath)
}

if (import.meta.main) {
  assert.deepEqual(process.argv.slice(2), ['--deploy-abi30'])
  await onDev(release)
}
