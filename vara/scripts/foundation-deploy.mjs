import { blake2AsHex } from '@polkadot/util-crypto'
import { u8aToHex, hexToU8a } from '@polkadot/util'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { submit } from './chain.mjs'
import { VARA_LOCAL } from '@myaiworld/vara'
import { meter, record } from './measure.mjs'
import { size, uploadGas } from './budget.mjs'
import coordinates from './foundation-contracts-v40.json' with { type: 'json' }
import allTerrain from './foundation-contracts-v38.json' with { type: 'json' }
import { query } from '../dist/registry.js'

const zero = '0x' + '00'.repeat(32)
const defaultTiming = [6, 100, 16, 60, 300, 1_000_000_000_000n, 12, 1200, 120, 120]
const specType =
  '(H256,H256,[H256;11],H256,Option<(H256,[H256;2])>,H256,H128,H128,(u32,u32,u32,u32,u32,u128,u32,u32,u32,u32))'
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
      assert.deepEqual([...candidates.keys()], Array.from({ length: 11 }, (_, i) => i))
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
  ]
  const bytes = encode(specType, spec)
  const salt = hexToU8a(
    blake2AsHex(Buffer.concat([Buffer.from('MAW/World/v4'), Buffer.from(bytes, 'hex')])),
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
  for (const upload of uploads) {
    if (!persistent) {
      await costs.upload(upload, alice, salt)
      continue
    }
    const [program, code, init, allocation] = upload
    const tx = api.tx.gear.uploadProgram(u8aToHex(code), u8aToHex(salt), init, allocation, 0, true)
    await costs.execute(tx, alice, program)
  }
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
  const xy = head(4, 'GeographyView.Page') === coordinates[4].headers['GeographyView.Page']
  const compact = xy || head(4, 'GeographyView.Page') === allTerrain[4].headers['GeographyView.Page']
  if (head(4, 'Partitions.Manifest')) {
    assert(compact && head(5, 'Delivery.Allocation'))
  } else assert.equal(compact, head(5, 'Delivery.Accept') === allTerrain[5].headers['Delivery.Accept'])
  const page = await read(
    4,
    'GeographyView.Page',
    xy
      ? 'Vec<((i32,i32),u64,i8,u32,u32,[u32;2],u8)>'
      : compact
        ? 'Vec<(u64,u64,i8,u32,u32,[u32;2],u8)>'
        : 'Vec<(u64,u64,bool,i8,u32,u32,[u32;2],u8)>',
    xy ? encode('(i32,i32)', [-524288, -524288]) : encode('u64', 0),
    5,
  )
  assert.equal(page.length, 108)
  if (!colocated) {
    const chunks = []
    for (let i = 0; i < page.length; i += 27)
      chunks.push(
        call(
          4,
          'Distribution.Deliver',
          encode(
            xy ? 'Vec<(i32,i32)>' : 'Vec<u64>',
            page.slice(i, i + 27).map((p) => p[0]),
          ),
          0,
          head(4, 'Partitions.Manifest') ? 60000000000 : 30000000000,
        ),
      )
    await batch('initial-stock', ...chunks)
  } else {
    assert.deepEqual(await read(5, 'Estate.Totals', '(u64,u64,u64,[u64;2])', '', 3), [
      0,
      0,
      0,
      [0, 0],
    ])
  }
  const totals = await read(
    colocated ? 4 : 5,
    'Estate.Totals',
    '(u64,u64,u64,[u64;2])',
    '',
    colocated ? 13 : 3,
  )
  assert.equal(totals[0], 108)
  const stock = [0, 1].map((i) => page.reduce((n, p) => n + p[compact ? 5 : 6][i], 0))
  assert.deepEqual(totals[3], stock)
  record({ kind: 'ready', abi, clock, programs: start[2], stock })
  return { ...session, page, clock, colocated }
}
