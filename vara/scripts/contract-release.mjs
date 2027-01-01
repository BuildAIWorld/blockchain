// ABI 44 candidate. Never reuse a published DEV journal.
import { surveyTiming, genesisEvidence } from './survey.mjs'
import { onDev } from './chain.mjs'
import live from './game-dev-v43-solo.json' with { type: 'json' }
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
import { deploy, genesisSlots } from './foundation-deploy.mjs'
import reviewed from './foundation-contracts-v32.json' with { type: 'json' }
import current from './foundation-contracts-v44.json' with { type: 'json' }

const rule =
  '(u32,u32,H256,H256,(u128,u128,u128,u128,u128),(u16,u16,u16,u16,u16),(u32,u32,u32,u32,u32,u32,u32))'
const zero = '0x' + '00'.repeat(32)
const initialRules = ([r, k, d]) => [
  1,
  0,
  zero,
  zero,
  [1e10, 1e12, 1e12, 1e12, 1e8],
  [10000, 5000, 5000, 5000, 10000],
  [200, r, 600, 5, 120, k, d],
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

async function inspect(ctx, pin, at) {
  const original = initialRules(pin.survey)
  const view = await ctx.api.at(at)
  const { read, encode } = reader(ctx, pin.peers, current)
  for (const [i, codeId] of pin.codes.entries()) {
    assert.equal(codeId, current[i].codeId)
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
        encode('u32', id),
        at,
      )
    const status = await read(role, 'Settlement.RuleStatus', '(' + rule + ',Option<u32>)', '', at)
    assert.deepEqual(status, [original, null])
    assert.deepEqual(await byId(1), original)
    assert.equal(await byId(0), null)
    assert.equal(await byId(4294967295), null)
  }
  assert.deepEqual(await read(6, 'Conversation.Windows', '(u32,u32)', '', at), [5, 120])
  console.log('Verified rules', at, original[0])
}

export const limitsType = '(u8,u8,u8,u16,u16)'
export const recordType = '(u32,u32,u32,H256,' + limitsType + ')'
export const usageType =
  '(' + limitsType + ',' + recordType + ',Option<' + recordType + '>,' + recordType + ',u8,u8)'
export const hard = [20, 64, 8, 1024, 4096]
export const defaults = [20, 64, 8, 12, 256]
export const parallelPath = '.local/check-38-' + live.block + '.json'
export const diffusionPath = '.local/check-37-' + live.block + '.json'
export const activityPath = '.local/check-33-' + live.block + '.json'
export const journalPath = '.local/check-32-' + live.block + '.json'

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
export function genesisPath(centers, instance) {
  assert(/^[0-9]{1,8}$/.test(instance))
  const digest = blake2AsHex(JSON.stringify(centers)).slice(2, 18)
  return '.local/check-42-positions-' + live.block + '-' + digest + '-' + instance + '.json'
}
export function candidatePath(centers, instance, survey) {
  assert(/^[0-9]{1,8}$/.test(instance))
  const digest = blake2AsHex(JSON.stringify([centers, surveyTiming(survey)])).slice(2, 18)
  return '.local/check-44-' + live.block + '-' + digest + '-' + instance + '.json'
}
export async function deployCheck(ctx, version, centers, instance, survey = surveyTiming()) {
  assert.equal(version, 44, 'Use the original Git revision for historical deployments')
  const path = candidatePath(centers, instance, survey)
  const { api, alice, aurora, operator, solara } = ctx
  const first = (await api.rpc.chain.getBlockHash(1)).toHex()
  assert.equal(first, live.block)
  const builds = artifacts(current)
  const codes = [...builds.values()].map((p) => p.codeId)
  const id = (pair) => u8aToHex(pair.publicKey)
  const founder = id(alice)
  const committee = [id(operator), id(solara)]
  const project = id(aurora)
  if (!existsSync(path)) {
    const nonce = u8aToHex(randomBytes(32))
    writeFileSync(path, JSON.stringify({ nonce, codes, first, centers, survey }), { flag: 'wx' })
  }
  const journal = JSON.parse(readFileSync(path, 'utf8'))
  assert.deepEqual([journal.first, journal.codes], [first, codes])
  assert.match(journal.nonce, /^0x[0-9a-f]{64}$/)
  assert.deepEqual(journal.centers, centers)
  assert.deepEqual(journal.survey, survey)
  if (journal.verified) return
  const session = await deploy(ctx, builds, {
    charter: [founder, committee],
    persistent: { nonce: journal.nonce, project, centers, survey },
  })
  const peers = session.start[2]
  const at = await session.at()
  const pin = {
    network: api.genesisHash.toHex(),
    block: first,
    abi: version,
    deployment: version,
    survey,
    centers,
    codes,
    birth: peers[3],
    root: {
      address: peers[0],
      origin: u8aToHex(session.salt),
      project,
      charter: { founder, committee, bond: [peers[8], codes[8]] },
    },
  }
  await inspect(ctx, { ...pin, peers }, at)
  const initial = [1, 0, 0, zero, defaults]
  assert.deepEqual(await reader(ctx, peers, current).usage(at), [hard, initial, null, initial, 0, 0])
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

export const historicalSoloPath = '.local/solo-32-' + live.block + '.json'
export const solo38Path = '.local/solo-38-' + live.block + '.json'
export const soloPath = '.local/solo-42-' + live.block + '.json'

export const candidateSoloPath = '.local/solo-44-' + live.block + '.json'

// All three observations must share a finalized block, including during delivery.
export async function verifySupply(read, at, count) {
  const generated = await read(4, 'GeographyView.Generated', '[u64;2]', '', at)
  const totals = await read(5, 'Estate.Totals', '(u64,u64,u64,[u64;2])', '', at)
  const supply = await read(5, 'Estate.Supply', 'Vec<(u8,u64,u64,u64,u64,u64,u64)>', '', at)
  const gap = count - totals[0]
  assert(gap >= 0)
  assert.deepEqual(supply.map(row => row[0]), [0, 1])
  const pending = supply.map(([i, amount, ...allocated]) => {
    assert.equal(allocated.length, 5)
    assert.equal(allocated.reduce((a, b) => a + b, 0), amount)
    assert.equal(amount, totals[3][i])
    const outstanding = generated[i] - amount
    assert(outstanding >= 0 && outstanding <= gap * [33, 20][i])
    return outstanding
  })
  return { totals, supply, pending }
}

export async function verifyOrigins({ read, encode }, at, sites, survey = surveyTiming()) {
  genesisSlots(sites)
  const [, cap, revealed, habitable, centers] = await read(
    4, 'GeographyView.Territory', '(u32,u64,u64,u64,Vec<(i32,i32)>)', '', at,
  )
  assert.deepEqual([centers, cap, revealed], [sites, 400000000, 9 * sites.length])
  assert(habitable > 0 && habitable <= revealed, 'No birth site')
  const stock = [0, 0]
  for (const [x, y] of centers) {
    const ring = Array.from({ length: 9 }, (_, i) => [x + i % 3 - 1, y + Math.floor(i / 3) - 1])
    const rows = await read(
      5, 'Estate.Page', 'Vec<Option<(u64,u64,u32,u32,bool)>>',
      encode('Vec<(i32,i32)>', ring), at,
    )
    assert.equal(rows.length, 9)
    for (const [owner, revision, wood, ore, prepared] of rows) {
      assert.deepEqual([owner, revision, prepared], [0, 0, false])
      stock[0] += wood
      stock[1] += ore
    }
  }
  const { totals, supply } = await verifySupply(read, at, revealed)
  assert.deepEqual(totals, [revealed, 0, 0, stock])
  assert.deepEqual(supply, stock.map((n, i) => [i, n, n, 0, 0, 0, 0]))
  const [abi, storage, pending] = await read(
    4, 'Partitions.Manifest', '(u16,H256,Vec<(i32,i32)>,u32,u32,u32,H256)', '', at,
  )
  assert.deepEqual([abi, storage, pending], [44, partitionCode, []])
  const evidence = await genesisEvidence({ read, encode }, at, survey)
  return { cap, revealed, habitable, centers, stock, storage, ...evidence }
}

export const partitionCode = '0x0953dbec5de2728890f1c36289d9cfcd6ba0ca4083798807145498f3149ec818'

export function checkSolo(journal, first, charter, codes) {
  assert.deepEqual([journal.first, journal.charter, journal.codes], [first, charter, codes])
  assert.match(journal.nonce, /^0x[0-9a-f]{64}$/)
  assert(journal.control, 'Unresolved Pure creation. Check finalized events before resuming.')
  assert.equal(journal.control.creator, charter[0])
  assert.notEqual(journal.control.pure, charter[0])
}

async function release(ctx, signer, expected) {
  const finalizedView = await ctx.api.at(await ctx.api.rpc.chain.getFinalizedHead())
  const survey = surveyTiming(JSON.parse(process.env.WORLD_SURVEY ?? '[4,4,8]'))
  const builds = artifacts(current)
  const { api } = ctx
  const first = (await api.rpc.chain.getBlockHash(1)).toHex()
  assert.equal(first, live.block)
  assert.equal(api.registry.chainTokens[0], 'TVARA')
  assert.equal(api.registry.chainDecimals[0], 12)
  const charter = soloCharter(signer, expected)
  const centers = JSON.parse(process.env.WORLD_CENTERS ?? '[[0,0]]')
  genesisSlots(centers)
  assert((await finalizedView.query.gearProgram.originalCodeStorage(partitionCode)).isSome)
  assert.equal(blake2AsHex(readFileSync('contracts/target/wasm32v1-none/release/world_partition.wasm')), partitionCode)
  const codes = [...builds.values()].map((p) => p.codeId)
  const fresh = !existsSync(candidateSoloPath)
  const journal = fresh
    ? { first, nonce: u8aToHex(randomBytes(32)), charter, codes, centers, survey }
    : JSON.parse(readFileSync(candidateSoloPath, 'utf8'))
  if (fresh) {
    // Never automatically repeat a createPure with an unknown outcome.
    writeFileSync(candidateSoloPath, JSON.stringify(journal), { flag: 'wx', mode: 0o600 })
    const events = await dispatch(api, api.tx.proxy.createPure('Any', DELAY, 0), signer)
    journal.control = await creationProof(api, events, charter[0])
    save(candidateSoloPath, journal)
  }
  assert.deepEqual(journal.centers, centers)
  assert.deepEqual(journal.survey, survey)
  checkSolo(journal, first, charter, codes)
  const { control, nonce } = journal
  checkOrigin(api, control)
  const { pure } = control
  const [rows] = await (await finalized(api)).view.query.proxy.proxies(pure)
  checkPolicy(rows, charter[0], null, true)
  if (journal.verified) return console.log('Already verified', candidateSoloPath)
  // The shared foundation harness calls its deployment signer "alice".
  const deployment = { api, ws: ctx.ws, alice: signer }
  if (!journal.pin) {
    const session = await deploy(deployment, builds, {
      charter,
      persistent: { nonce, project: pure, centers, survey },
    })
    const pin = {
      network: api.genesisHash.toHex(),
      block: first,
      abi: 44,
      deployment: 44,
      survey,
      centers,
      partitionCode,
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
    save(candidateSoloPath, journal)
  }
  const { pin, peers, at } = journal
  assert.deepEqual(pin.codes, codes)
  await inspect(deployment, { ...pin, peers }, at)
  const initial = [1, 0, 0, zero, defaults]
  const snapshot = reader(deployment, peers, current)
  await verifyOrigins(snapshot, at, centers, survey)
  assert.deepEqual(await snapshot.usage(at), [hard, initial, null, initial, 0, 0])
  // Endow partition creation independently of player funds. Resume after a finalized transfer.
  const ed = api.consts.balances.existentialDeposit.toBigInt()
  const deposits = []
  for (const [role, reserve] of [[4, 24n], [5, 16n]]) {
    const { data } = await api.query.system.account(peers[role])
    const amount = reserve * ed + data.frozen.toBigInt() - data.free.toBigInt()
    if (amount > 0n) deposits.push(api.tx.balances.transferKeepAlive(peers[role], amount))
  }
  if (deposits.length) await dispatch(api, api.tx.utility.batchAll(deposits), signer)
  save(candidateSoloPath, { ...journal, verified: true })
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
