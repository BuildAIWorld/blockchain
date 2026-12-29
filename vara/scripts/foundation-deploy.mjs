import { blake2AsHex } from '@polkadot/util-crypto'
import { u8aToHex, hexToU8a } from '@polkadot/util'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { submit } from './chain.mjs'
import { VARA_LOCAL } from '@myaiworld/vara'
import { meter, record } from './measure.mjs'
import { size, uploadGas } from './budget.mjs'
import { setTimeout as wait } from 'node:timers/promises'
import { verifier40, payload } from './beacon.mjs'
import { query } from '../dist/registry.js'

const zero = '0x' + '00'.repeat(32)
const defaultTiming = [6, 100, 16, 60, 300, 1_000_000_000_000n, 12, 1200, 120, 120]
const specType =
  '(H256,H256,[H256;11],H256,Option<(H256,[H256;2])>,H256,H128,H128,(u32,u32,u32,u32,u32,u128,u32,u32,u32,u32),(u8,[(i32,i32);9]))'
export function genesisSlots(sites) {
  assert(Array.isArray(sites) && sites.length >= 1 && sites.length <= 9)
  if (sites.length === 1) assert.deepEqual(sites[0], [0, 0])
  for (const [i, p] of sites.entries()) {
    assert(
      Array.isArray(p) &&
        p.length === 2 &&
        p.every((v) => Number.isInteger(v) && v >= -524287 && v <= 524286),
    )
    for (const [x, y] of sites.slice(0, i))
      assert(Math.max(Math.abs(x - p[0]), Math.abs(y - p[1])) >= 4)
  }
  return [sites.length, Array.from({ length: 9 }, (_, i) => sites[i] ?? [0, 0])]
}

export function gamePrograms(builds) {
  const names = ['world-registry', 'environment', 'catalog', 'resident', 'world', 'land', 'message']
  const selected = new Map()
  for (const [role, name] of names.entries()) {
    const program = builds.get(role)
    assert.equal(program?.pkg, name)
    assert.equal(program.role, role)
    selected.set(role, program)
  }
  return selected
}

export async function deploy(
  ctx,
  candidates,
  { partial = false, charter = null, metering = false, persistent = null, rehearsal = null } = {},
) {
  assert.equal(ctx.api.genesisHash.toHex(), VARA_LOCAL)
  assert.equal((await ctx.api.rpc.system.chainType()).toString(), 'Development')
  const { api, ws, alice, aurora } = ctx
  assert.equal(
    [...candidates.values()].some((p) => p.probe),
    metering,
  )
  if ([...candidates.values()].some((p) => p.districtProbe)) {
    assert(!persistent && !metering && !partial && candidates.size === 10 && charter)
    assert(![...candidates.values()].some((p) => p.stackProbe))
    assert.deepEqual(
      [...candidates].filter(([, p]) => p.districtProbe).map(([i]) => i),
      [4],
    )
  }
  if ([...candidates.values()].some((p) => p.stackProbe)) {
    assert(!persistent && !metering && !partial && candidates.size === 10 && charter)
    assert.deepEqual(
      [...candidates].filter(([, p]) => p.stackProbe).map(([i]) => i),
      [3, 4],
    )
  }
  const colocated = !!candidates.get(4)?.headers['Estate.Totals']
  assert(!colocated || (metering && candidates.get(3).probe))
  if (metering) assert(!charter && !partial && candidates.size === 7)
  if (persistent) {
    assert(!metering && !partial && !rehearsal)
    if (charter) {
      assert.deepEqual(
        [...candidates.keys()],
        Array.from({ length: 11 }, (_, i) => i),
      )
      assert.equal(candidates.get(10).pkg, 'treasury')
    } else assert.deepEqual([...candidates.keys()], [...gamePrograms(candidates).keys()])
  }
  if (rehearsal) {
    assert(!persistent && !partial && !metering && charter && candidates.size === 11)
    assert.equal(candidates.get(10).pkg, 'treasury')
  }
  const costs = persistent
    ? {
        execute: (tx, pair, label) =>
          submit(tx, pair, (hash) => console.log('Finalized', label, hash)),
      }
    : await meter(
        ctx,
        partial
          ? 'incomplete'
          : colocated
            ? 'isolated-colocated'
            : metering
              ? 'isolated-lock'
              : 'world',
      )
  const owner = u8aToHex(alice.publicKey)
  const encode = (type, value) => u8aToHex(api.createType(type, value).toU8a()).slice(2)
  const at = async () => (await api.rpc.chain.getFinalizedHead()).toHex()
  const abi = blake2AsHex(JSON.stringify([...candidates.values()].map((p) => [p.role, p.headers])))
  const codes = Array(11).fill(zero)
  for (const [role, p] of candidates) codes[role] = p.codeId
  // Deliberately withhold two mandatory programs. These code commitments have
  // no corresponding Wasm or signer and must never produce an active manifest.
  if (partial) for (const role of [3, 5]) codes[role] = blake2AsHex('missing-' + role)
  const head = (role, key) => candidates.get(role).headers[key]
  const sites = persistent?.centers ?? [[0, 0]]
  assert(head(4, 'WorldAtlas.Begin'), 'ABI 41 required')
  const spec = [
    api.genesisHash.toHex(),
    persistent?.nonce ?? rehearsal?.nonce ?? u8aToHex(randomBytes(32)),
    codes,
    persistent?.project ?? rehearsal?.project ?? u8aToHex(aurora.publicKey),
    charter,
    abi,
    head(0, 'Directory.Attest'),
    head(1, 'Registration.Grant'),
    persistent?.timing ?? defaultTiming,
    genesisSlots(sites),
  ]
  const bytes = encode(specType, spec)
  const salt = hexToU8a(
    blake2AsHex(Buffer.concat([Buffer.from('MAW/World/v5'), Buffer.from(bytes, 'hex')])),
  )
  const address = (role) =>
    blake2AsHex(Buffer.concat([Buffer.from('program_from_user'), hexToU8a(codes[role]), salt]))
  const read = async (role, key, type, params = '', service = 1) =>
    query(
      { api, ws, owner, program: address(role) },
      head(role, key) + params,
      await at(),
      type,
      0,
      service,
    )
  const call = (role, key, params = '', value = 0, gas = 15000000000) =>
    api.tx.gear.sendMessage(address(role), head(role, key) + params, gas, value, true)
  const batch = (label, ...calls) => costs.execute(api.tx.utility.batchAll(calls), alice, label)
  const uploads = []
  for (const [role, p] of candidates) {
    const init = head(role, 'Program.New') + bytes
    if (persistent) {
      const previous = await api.query.gearProgram.programStorage(address(role))
      if (previous.isSome) {
        const active = previous.toJSON().active
        assert.equal(active?.codeId, p.codeId)
        assert.equal(active.state.initialized, null)
        continue
      }
    }
    const gas = await ws.send('gear_calculateGasForUpload', [
      owner,
      u8aToHex(p.code),
      init,
      0,
      true,
    ])
    const limit = api.consts.gearGas.blockGasLimit.toNumber()
    const minimum = uploadGas(gas.min_limit, limit)
    // Runtime upload estimates may omit part of World initialization.
    const allocation =
      persistent && role === 4
        ? Math.min(limit, Math.max(minimum, Math.ceil(gas.min_limit * 1.6)))
        : minimum
    uploads.push([address(role), p.code, init, allocation])
  }
  // Reuse already verified code on the same DEV. Every instance still has
  // its own salt and constructor, even when all programs fit in one batch.
  const creates = []
  for (const upload of uploads) {
    if (!persistent) {
      await costs.upload(upload, alice, salt)
      continue
    }
    const [program, code, init, allocation] = upload
    const codeId = blake2AsHex(code)
    if ((await api.query.gearProgram.originalCodeStorage(codeId)).isSome) {
      creates.push(
        api.tx.gear.createProgram(
          codeId,
          u8aToHex(salt),
          init,
          Math.max(15000000000, allocation),
          0,
          true,
        ),
      )
      continue
    }
    const tx = api.tx.gear.uploadProgram(u8aToHex(code), u8aToHex(salt), init, allocation, 0, true)
    await costs.execute(tx, alice, program)
  }
  if (creates.length) await batch('instantiate', ...creates)
  if (persistent) {
    const view = await api.at(await at())
    for (const [role, p] of candidates) {
      const active = (await view.query.gearProgram.programStorage(address(role))).toJSON()?.active
      assert.equal(active?.codeId, p.codeId)
      assert.equal(active.state.initialized, null)
      const compiled = (await view.query.gearProgram.instrumentedCodeStorage(p.codeId)).unwrap()
      const limit = api.consts.gear.schedule.toJSON().limits.codeLen
      const instrumented = compiled.bytes.length
      const report = size({ bytes: p.code.length, instrumented, limit })
      console.log(
        p.pkg,
        'installed bytes',
        instrumented,
        'node limit',
        limit,
        'remaining',
        report.remaining,
      )
    }
  }
  const root = () =>
    read(0, 'Directory.Descriptor', '(' + specType + ',H256,[H256;11],u16,u16,(u32,u64))')
  const start = await root()
  assert.equal(start[1], u8aToHex(salt))
  const mask = codes.reduce((v, c, i) => (c === zero ? v : v | (1 << i)), 0)
  assert.equal(encode(specType, start[0]), bytes)
  assert.equal(start[3], mask)
  if (!persistent) assert.deepEqual(start.slice(3), [mask, 1, [0, 0]])
  for (const role of candidates.keys()) assert.equal(start[2][role], address(role))
  const session = {
    api,
    alice,
    costs,
    owner,
    read,
    encode,
    call,
    root,
    batch,
    salt,
    abi,
    address,
    spec,
    start,
    at,
  }
  if (partial) return session
  const roles = [...candidates.keys()].filter((i) => i > 0)
  const pending = roles.filter((i) => !(start[4] & (1 << i)))
  if (pending.length)
    await batch('attest', ...pending.map((role) => call(role, 'Registration.Attest')))
  assert.deepEqual((await root()).slice(3), [mask, mask, start[5]])
  await batch(
    'activate',
    call(0, 'Directory.Activate'),
    ...roles.map((role) => call(0, 'Directory.Deliver', encode('u8', role))),
  )
  const clock = (await root())[5]
  assert(clock[0] > 0)
  for (const role of roles) {
    const desc = await read(role, 'Registration.Descriptor', '(H256,u8,H256,(u32,u64))')
    assert.deepEqual(desc, [u8aToHex(salt), role, address(0), clock])
  }
  const point = '(i32,i32)'
  const status = () =>
    read(
      4,
      'Rounds.Status',
      '(u32,u32,u32,u64,u128,Vec<(i32,i32)>,Option<(u32,Vec<(i32,i32)>,u128)>)',
      encode('u64', 0),
      10,
    )
  const genesis = encode('u32', 0)
  const witness = () => read(4, 'Rounds.Witness', 'Option<(u64,u32,Option<[u8;48]>)>', genesis, 10)
  const inputs = () =>
    read(
      4,
      'Rounds.Inputs',
      '(u32,H256,Option<(u32,u32,H256)>,Option<(u32,u32,H256)>)',
      genesis,
      10,
    )
  const [now, round, end, known] = await status()
  if (!known) {
    assert.equal(round, 0)
    if (!end || (now > end + 2 && (await inputs()).slice(2).includes(null)))
      await batch('genesis-seal', call(4, 'WorldAtlas.Begin', '', 0, 50000000000))
    const deadline = (await status())[2]
    assert(deadline > 0)
    for (let i = 0; (await status())[0] < deadline + 2; i++) {
      assert(i < 180, 'pending genesis samples')
      await wait(1000)
    }
    const [count, digest, first, last] = await inputs()
    assert.deepEqual(
      [count, digest, first?.[0], last?.[0]],
      [0, zero, deadline, deadline + 2],
      'sampling missed, resume same journal',
    )
    const [ms, pulse, signed] = await witness()
    assert.equal(pulse, Math.ceil((ms - 1692803367000) / 3000) + 3)
    if (!signed) {
      const { signature } = await import('./relay.mjs')
      let sig
      for (let i = 0; i < 20 && !sig; i++) {
        sig = await signature(pulse).catch(() => null)
        if (!sig) await wait(1000)
      }
      assert(sig, 'resume this pulse later')
      const body = payload(api, address(4), 0, pulse, sig)
      const gas = await ws.send('gear_calculateGasForHandle', [
        owner,
        verifier40.address,
        body,
        0,
        true,
      ])
      const limit = api.consts.gearGas.blockGasLimit.toNumber()
      assert(gas.min_limit > 0 && gas.min_limit <= limit)
      console.log('Genesis samples', deadline, deadline + 2, pulse, gas)
      await batch(
        'genesis-proof',
        api.tx.gear.sendMessage(
          verifier40.address,
          body,
          Math.min(limit, Math.ceil(gas.min_limit * 1.5)),
          0,
          true,
        ),
      )
      assert.equal((await witness())[2], sig)
    }
  }
  const [, cap, revealed, habitable, centers] = await read(
    4,
    'GeographyView.Territory',
    '(u32,u64,u64,u64,Vec<' + point + '>)',
    '',
    5,
  )
  assert.deepEqual([cap, revealed, centers], [400000000, 9 * sites.length, sites])
  const pendingCells = async () =>
    (await read(4, 'Partitions.Manifest', '(u16,H256,Vec<(i32,i32)>,u32,u32,u32,H256)', '', 3))[2]
  const scope = ([x, y]) =>
    1 + Math.floor((x + 524288) / 1024) + Math.floor((y + 524288) / 1024) * 1024
  const groups = Map.groupBy(await pendingCells(), scope)
  const ed = api.consts.balances.existentialDeposit.toBigInt()
  const { data } = await api.query.system.account(address(4))
  if (groups.size && data.free.toBigInt() === ed && data.frozen.toBigInt() === ed)
    await batch(
      'region-deposits',
      api.tx.balances.transferKeepAlive(address(4), BigInt(groups.size + 1) * ed),
    )
  // A region can acknowledge only one prefix at a time. Disjoint regions
  // may progress in parallel within the block Gas limit.
  const fanout = Math.min(4, Math.floor(api.consts.gearGas.blockGasLimit.toNumber() / 100000000000))
  assert(fanout > 0)
  for (let left = groups; left.size;) {
    const scopes = [...left.keys()].slice(0, fanout)
    await batch(
      'genesis-flush-' + scopes.join('-'),
      ...scopes.map((r) => call(4, 'Partitions.Flush', encode('u32', r), 0, 100000000000)),
    )
    const remaining = Map.groupBy(await pendingCells(), scope)
    for (const r of scopes)
      assert((remaining.get(r)?.length ?? 0) <= Math.max(0, left.get(r).length - 32))
    left = remaining
  }
  assert.deepEqual((await status()).slice(1, 4), [1, 0, revealed])
  const [delivered, owned, used, stock] = await read(
    5,
    'Estate.Totals',
    '(u64,u64,u64,[u64;2])',
    '',
    3,
  )
  assert.deepEqual([delivered, owned, used], [revealed, 0, 0])
  assert.deepEqual(await read(4, 'GeographyView.Unallocated', '[u64;2]', '', 5), [
    cap * 16 - stock[0],
    cap * 8 - stock[1],
  ])
  const kind = habitable ? 'ready' : 'no-birth-site'
  record({ kind, abi, clock, programs: start[2], stock, centers, habitable })
  console.log(kind, revealed, habitable, centers, stock)
  if (!habitable)
    console.warn('NO_BIRTH_SITE: deploy a separate world with a fresh instance number')
  return { ...session, clock, habitable }
}
