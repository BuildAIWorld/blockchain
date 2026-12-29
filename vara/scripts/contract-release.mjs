// Solo uses ABI 38. Each test ABI has its own resumable journal on the same DEV.
import { beacon, verifier, verifier37, verifier40 } from './beacon.mjs'
import { onDev } from './chain.mjs'
import previous from './game-dev-v29.json' with { type: 'json' }
import assert from 'node:assert/strict'
import {
  closeSync,
  constants,
  existsSync,
  fstatSync,
  openSync,
  readFileSync,
  writeFileSync,
} from 'node:fs'
import { randomBytes } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import { u8aToHex } from '@polkadot/util'
import { Keyring } from '@polkadot/api'
import { blake2AsHex, encodeAddress, mnemonicValidate } from '@polkadot/util-crypto'
import { query } from '../dist/registry.js'
import {
  checkOrigin,
  checkPolicy,
  creationProof,
  DELAY,
  dispatch,
  finalized,
  save,
} from './project-control.mjs'
import { programs } from './foundation-build.mjs'
import { checkMetadata } from './foundation-abi.mjs'
import { deploy } from './foundation-deploy.mjs'
import current from './foundation-contracts-v38.json' with { type: 'json' }
import reviewed from './foundation-contracts-v32.json' with { type: 'json' }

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

export function artifacts(lock = reviewed) {
  const builds = new Map()
  for (const [role, [pkg, file, , flags]] of programs.entries()) {
    const name = flags ? file : 'world_' + file
    const suffix = [3, 4, 5, 7, 9].includes(role) ? '.opt.wasm' : '.wasm'
    const code = readFileSync('contracts/target/wasm32v1-none/release/' + name + suffix)
    builds.set(role, {
      ...lock[role],
      role,
      pkg,
      code,
      codeId: blake2AsHex(code),
      bytes: code.length,
    })
  }
  checkMetadata(builds, lock)
  return builds
}

async function inspect(ctx, pin, at, expected = original, pending = null, windows = [5, 120], lock = reviewed) {
  const { api, ws, alice } = ctx
  const view = await api.at(at)
  const owner = u8aToHex(alice.publicKey)
  const read = (i, name, type, params = '') => {
    const { headers, services } = lock[i]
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
    assert.equal(codeId, lock[i].codeId)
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

export const limitsType = '(u8,u8,u8,u16,u16)'
export const recordType = '(u32,u32,u32,H256,' + limitsType + ')'
export const usageType =
  '(' + limitsType + ',' + recordType + ',Option<' + recordType + '>,' + recordType + ',u8,u8)'
export const hard = [20, 64, 8, 1024, 4096]
export const defaults = [20, 64, 8, 12, 256]
export const initialCoordinatePath = '.local/check-40-' + previous.block + '.json'
export const coordinatePath = '.local/check-40b-' + previous.block + '.json'
export const partitionPath = '.local/check-39-' + previous.block + '.json'
export const parallelPath = '.local/check-38-' + previous.block + '.json'
export const diffusionPath = '.local/check-37-' + previous.block + '.json'
export const activityPath = '.local/check-33-' + previous.block + '.json'
export const journalPath = '.local/check-32-' + previous.block + '.json'

export function reader({ api, ws, alice }, peers, lock = reviewed) {
  const owner = u8aToHex(alice.publicKey)
  const encode = (type, value) => u8aToHex(api.createType(type, value).toU8a()).slice(2)
  const at = async () => (await api.rpc.chain.getFinalizedHead()).toHex()
  const height = async (hash) =>
    Number((await (await api.at(hash)).query.gear.blockNumber()).toString())
  const read = async (role, key, type, params = '', hash) => {
    const { headers, services } = lock[role]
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

export async function verifyChange(ctx, peers, parent, start, values, anchor) {
  const { at, height, usage, read, encode } = reader(ctx, peers)
  let tip = anchor ?? (await at())
  if (anchor) assert.equal(await height(anchor), start + 1)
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

export function soloCharter(pair, expected) {
  const founder = u8aToHex(pair.publicKey)
  assert.equal(encodeAddress(pair.publicKey, 137), expected, 'Wrong founder')
  assert.notEqual(founder, zero)
  return [founder, [zero, zero]]
}

function loadSigner(expected) {
  const file = new URL('../.local/mnemonic-seed.txt', import.meta.url)
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW)
  try {
    const stat = fstatSync(fd)
    assert(
      stat.isFile() && stat.uid === process.getuid() && !(stat.mode & 0o077) && stat.size <= 512,
    )
    const words = readFileSync(fd, 'utf8').trim().split(/\s+/)
    assert(words.length === 12 && mnemonicValidate(words.join(' ')))
    const signer = new Keyring({ type: 'sr25519', ss58Format: 137 }).addFromMnemonic(
      words.join(' '),
    )
    soloCharter(signer, expected)
    return signer
  } catch {
    throw Error('Check local signing file, permissions and public address')
  } finally {
    closeSync(fd)
  }
}

// A disposable DEV deployment uses public accounts and a separate journal.
// It has no proxy, private signer, production pin or release authority.
export async function deployCheck(ctx, version = 32) {
  assert([32, 33, 37, 38, 39, 40].includes(version))
  const lock =
    version === 32
      ? reviewed
      : (await import('./foundation-contracts-v' + version + '.json', { with: { type: 'json' } }))
          .default
  const path = {
    32: journalPath,
    33: activityPath,
    37: diffusionPath,
    38: parallelPath,
    39: partitionPath,
    40: coordinatePath,
  }[version]
  const expected = version === 40 ? verifier40 : version >= 37 ? verifier37 : beacon
  const { api, alice, aurora, operator, solara } = ctx
  const first = (await api.rpc.chain.getBlockHash(1)).toHex()
  assert.equal(first, previous.block)
  verifier(expected)
  const finalizedView = await ctx.api.at(await ctx.api.rpc.chain.getFinalizedHead())
  const verifierState = (
    await finalizedView.query.gearProgram.programStorage(expected.address)
  ).toJSON()?.active
  assert.equal(verifierState?.codeId, expected.codeId)
  assert.equal(verifierState.state.initialized, null)
  const builds = artifacts(lock)
  const codes = [...builds.values()].map((p) => p.codeId)
  const id = (pair) => u8aToHex(pair.publicKey)
  const founder = id(alice)
  const committee = [id(operator), id(solara)]
  const project = id(aurora)
  if (!existsSync(path)) {
    const nonce = u8aToHex(randomBytes(32))
    writeFileSync(path, JSON.stringify({ nonce, codes, first }), { flag: 'wx' })
  }
  const journal = JSON.parse(readFileSync(path, 'utf8'))
  assert.deepEqual([journal.first, journal.codes], [first, codes])
  assert.match(journal.nonce, /^0x[0-9a-f]{64}$/)
  if (journal.verified) return
  const session = await deploy(ctx, builds, {
    charter: [founder, committee],
    persistent: { nonce: journal.nonce, project },
  })
  const peers = session.start[2]
  const at = await session.at()
  const pin = {
    network: api.genesisHash.toHex(),
    block: first,
    abi: version,
    deployment: version,
    codes,
    birth: peers[3],
    root: {
      address: peers[0],
      origin: u8aToHex(session.salt),
      project,
      charter: { founder, committee, bond: [peers[8], codes[8]] },
    },
  }
  await inspect(ctx, { ...pin, peers }, at, original, null, [5, 120], lock)
  const initial = [1, 0, 0, zero, defaults]
  assert.deepEqual(await reader(ctx, peers, lock).usage(at), [hard, initial, null, initial, 0, 0])
  save(path, {
    ...journal,
    at,
    pin,
    peers,
    abiHash: session.abi,
    transitions: [],
    verified: true,
  })
  console.log('Verified test world', version, pin.root.origin)
}

export const historicalSoloPath = '.local/solo-32-' + previous.block + '.json'
export const soloPath = '.local/solo-38-' + previous.block + '.json'

export async function verifyOrigins({ read, encode }, at, xy = false) {
  const plot = xy ? '(i32,i32)' : 'u64'
  const [side, cap, revealed, habitable, centers] = await read(
    4, 'GeographyView.Territory', '(u32,u64,u64,u64,Vec<' + plot + '>)', '', at,
  )
  assert.deepEqual([side, cap, revealed, habitable, new Set(centers.map(String)).size], [256, 400000000, 108, 108, 12])
  const page = await read(
    4, 'GeographyView.Page', 'Vec<(' + plot + ',u64,i8,u32,u32,[u32;2],u8)>', encode(plot, xy ? [-524288, -524288] : 0), at,
  )
  const ids = page.map(([id]) => id)
  assert.equal(page.length, 108)
  const keys = new Set(ids.map(String))
  assert.equal(keys.size, 108)
  assert(centers.every((id) => keys.has(String(id))))
  const expected = page.map((row) => {
    const [, discoverer, , until, round, [wood, ore]] = row
    assert.deepEqual([row.length, discoverer, until, round], [7, 0, 0, 0])
    return [0, 0, wood, ore, false]
  })
  const holdings = await read(
    5, 'Estate.Page', 'Vec<Option<(u64,u64,u32,u32,bool)>>', encode('Vec<' + plot + '>', ids), at,
  )
  assert.deepEqual(holdings, expected)
  const stock = [2, 3].map((i) => expected.reduce((sum, p) => sum + p[i], 0))
  assert.deepEqual(await read(5, 'Estate.Totals', '(u64,u64,u64,[u64;2])', '', at), [108, 0, 0, stock])
  const remaining = await read(4, 'GeographyView.Unallocated', '[u64;2]', '', at)
  assert.deepEqual(remaining, [cap * 16 - stock[0], cap * 8 - stock[1]])
  return { cap, revealed, stock, remaining }
}

export function checkSolo(journal, first, charter, codes) {
  assert.deepEqual([journal.first, journal.charter, journal.codes], [first, charter, codes])
  assert.match(journal.nonce, /^0x[0-9a-f]{64}$/)
  assert(journal.control, 'Unresolved Pure creation. Check finalized events before resuming.')
  assert.equal(journal.control.creator, charter[0])
  assert.notEqual(journal.control.pure, charter[0])
}

async function release(ctx, signer, expected) {
  verifier(verifier37)
  const finalizedView = await ctx.api.at(await ctx.api.rpc.chain.getFinalizedHead())
  const verifierState = (
    await finalizedView.query.gearProgram.programStorage(verifier37.address)
  ).toJSON()?.active
  assert.equal(verifierState?.codeId, verifier37.codeId)
  assert.equal(verifierState.state.initialized, null)
  const builds = artifacts(current)
  const { api } = ctx
  const first = (await api.rpc.chain.getBlockHash(1)).toHex()
  assert.equal(first, previous.block)
  assert.equal(api.registry.chainTokens[0], 'TVARA')
  assert.equal(api.registry.chainDecimals[0], 12)
  const charter = soloCharter(signer, expected)
  const codes = [...builds.values()].map((p) => p.codeId)
  const fresh = !existsSync(soloPath)
  const journal = fresh
    ? { first, nonce: u8aToHex(randomBytes(32)), charter, codes }
    : JSON.parse(readFileSync(soloPath, 'utf8'))
  if (fresh) {
    // Never automatically repeat a createPure with an unknown outcome.
    writeFileSync(soloPath, JSON.stringify(journal), { flag: 'wx', mode: 0o600 })
    const events = await dispatch(api, api.tx.proxy.createPure('Any', DELAY, 0), signer)
    journal.control = await creationProof(api, events, charter[0])
    save(soloPath, journal)
  }
  checkSolo(journal, first, charter, codes)
  const { control, nonce } = journal
  checkOrigin(api, control)
  const { pure } = control
  const [rows] = await (await finalized(api)).view.query.proxy.proxies(pure)
  checkPolicy(rows, charter[0], null, true)
  if (journal.verified) return console.log('Already verified', soloPath)
  // The shared foundation harness calls its deployment signer "alice".
  const deployment = { api, ws: ctx.ws, alice: signer }
  if (!journal.pin) {
    const session = await deploy(deployment, builds, {
      charter,
      persistent: { nonce, project: pure },
    })
    const pin = {
      network: api.genesisHash.toHex(),
      block: first,
      abi: 38,
      deployment: 38,
      root: {
        address: session.address(0),
        code: codes[0],
        origin: u8aToHex(session.salt),
        project: pure,
        charter: {
          founder: charter[0],
          committee: charter[1],
          bond: [session.address(8), codes[8]],
        },
      },
      codes,
      birth: session.address(3),
      control,
      manifest: blake2AsHex('M004/Workshop/1'),
      workshopCode: codes[9],
    }
    Object.assign(journal, {
      at: await session.at(),
      pin,
      peers: session.start[2],
      abiHash: session.abi,
      transitions: [],
    })
    save(soloPath, journal)
  }
  const { pin, peers, at } = journal
  assert.deepEqual(pin.codes, codes)
  await inspect(deployment, { ...pin, peers }, at, original, null, [5, 120], current)
  const initial = [1, 0, 0, zero, defaults]
  const snapshot = reader(deployment, peers, current)
  await verifyOrigins(snapshot, at)
  assert.deepEqual(await snapshot.usage(at), [hard, initial, null, initial, 0, 0])
  save(soloPath, { ...journal, verified: true })
  console.log('Verified solo DEV deployment', pin.root.origin)
}

if (import.meta.main) {
  assert.equal(process.argv.length, 4)
  assert.equal(process.argv[2], '--deploy-solo')
  await onDev(async (ctx) => {
    const signer = loadSigner(process.argv[3])
    try {
      await release(ctx, signer, process.argv[3])
    } finally {
      signer.lock()
    }
  })
}
