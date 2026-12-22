import { blake2AsHex } from '@polkadot/util-crypto'
import { u8aToHex, hexToU8a } from '@polkadot/util'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { VARA_LOCAL } from '@myaiworld/vara'
import { meter, record } from './measure.mjs'
import { query } from '../dist/registry.js'

const zero = '0x' + '00'.repeat(32)
const specType = '(H256,H256,[H256;10],H256,Option<(H256,[H256;2])>,H256,H128,H128)'
export async function deploy(ctx, candidates, { partial = false, charter = null } = {}) {
  assert.equal(ctx.api.genesisHash.toHex(), VARA_LOCAL)
  assert.equal((await ctx.api.rpc.system.chainType()).toString(), 'Development')
  const { api, ws, alice, aurora } = ctx
  const costs = await meter(ctx, partial ? 'incomplete' : 'world')
  const owner = u8aToHex(alice.publicKey)
  const encode = (type, value) => u8aToHex(api.createType(type, value).toU8a()).slice(2)
  const at = async () => (await api.rpc.chain.getFinalizedHead()).toHex()
  const abi = blake2AsHex(JSON.stringify([...candidates.values()].map((p) => [p.role, p.headers])))
  const codes = Array(10).fill(zero)
  for (const [role, p] of candidates) codes[role] = p.codeId
  // Deliberately withhold two mandatory programs. These code commitments have
  // no corresponding Wasm or signer and must never produce an active manifest.
  if (partial) for (const role of [3, 5]) codes[role] = blake2AsHex('missing-' + role)
  const head = (role, key) => candidates.get(role).headers[key]
  const spec = [
    api.genesisHash.toHex(),
    u8aToHex(randomBytes(32)),
    codes,
    u8aToHex(aurora.publicKey),
    charter,
    abi,
    head(0, 'Directory.Attest'),
    head(1, 'Registration.Grant'),
  ]
  const bytes = encode(specType, spec)
  const salt = hexToU8a(
    blake2AsHex(Buffer.concat([Buffer.from('MAW/World/v3'), Buffer.from(bytes, 'hex')])),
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
    const gas = await ws.send('gear_calculateGasForUpload', [
      owner,
      u8aToHex(p.code),
      init,
      0,
      true,
    ])
    assert(gas.min_limit > 0 && gas.min_limit <= 50000000000)
    uploads.push([address(role), p.code, init])
  }
  for (const upload of uploads) await costs.upload(upload, alice, salt)
  const root = () =>
    read(0, 'Directory.Descriptor', '(' + specType + ',H256,[H256;10],u16,u16,(u32,u64))')
  const start = await root()
  assert.equal(start[1], u8aToHex(salt))
  const mask = codes.reduce((v, c, i) => (c === zero ? v : v | (1 << i)), 0)
  assert.deepEqual(start.slice(3), [mask, 1, [0, 0]])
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
  await batch('attest', ...roles.map((role) => call(role, 'Registration.Attest')))
  assert.deepEqual((await root()).slice(3), [mask, mask, [0, 0]])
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
  const page = await read(
    4,
    'GeographyView.Page',
    'Vec<(u64,u64,bool,i8,u32,u32,[u32;2],u8)>',
    encode('u64', 0),
    5,
  )
  assert.equal(page.length, 108)
  const chunks = []
  for (let i = 0; i < page.length; i += 27)
    chunks.push(
      call(
        4,
        'Distribution.Deliver',
        encode(
          'Vec<u64>',
          page.slice(i, i + 27).map((p) => p[0]),
        ),
        0,
        30000000000,
      ),
    )
  await batch('initial-stock', ...chunks)
  const totals = await read(5, 'Estate.Totals', '(u64,u64,u64,[u64;2])', '', 3)
  assert.equal(totals[0], 108)
  const stock = [0, 1].map((i) => page.reduce((n, p) => n + p[6][i], 0))
  assert.deepEqual(totals[3], stock)
  record({ kind: 'ready', abi, clock, programs: start[2], stock })
  return { ...session, page, clock }
}
