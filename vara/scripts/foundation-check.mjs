import { blake2AsHex } from '@polkadot/util-crypto'
import { u8aToHex, hexToU8a } from '@polkadot/util'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { buildPrograms } from './foundation-build.mjs'
import { withProjectNode } from './project-node.mjs'
import { meter, record } from './measure.mjs'
import { query } from '../dist/registry.js'

const zero = '0x' + '00'.repeat(32)
const specType = '(H256,H256,[H256;10],H256,Option<(H256,[H256;2])>,H256,H128,H128)'
const candidates = new Map([...buildPrograms()].filter(([role]) => [0, 1, 2, 4].includes(role)))
await withProjectNode(async (ctx) => {
  const { api, ws, alice, aurora } = ctx
  const costs = await meter(ctx, 'incomplete')
  const owner = u8aToHex(alice.publicKey)
  const encode = (type, value) => u8aToHex(api.createType(type, value).toU8a()).slice(2)
  const at = async () => (await api.rpc.chain.getFinalizedHead()).toHex()
  const abi = blake2AsHex(JSON.stringify([...candidates.values()].map((p) => [p.role, p.headers])))
  const codes = Array(10).fill(zero)
  for (const [role, p] of candidates) codes[role] = p.codeId
  // Deliberately withhold two mandatory programs. These code commitments have
  // no corresponding Wasm or signer and must never produce an active manifest.
  for (const role of [3, 5]) codes[role] = blake2AsHex('missing-' + role)
  const head = (role, key) => candidates.get(role).headers[key]
  const spec = [
    api.genesisHash.toHex(),
    u8aToHex(randomBytes(32)),
    codes,
    u8aToHex(aurora.publicKey),
    null,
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
  const call = (role, key, params = '') =>
    api.tx.gear.sendMessage(address(role), head(role, key) + params, 15000000000, 0, true)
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
  assert.deepEqual(start.slice(3), [63, 1, [0, 0]])
  for (const role of candidates.keys()) assert.equal(start[2][role], address(role))
  await batch('attest', ...[1, 2, 4].map((role) => call(role, 'Registration.Attest')))
  await batch(
    'reject',
    call(0, 'Directory.Attest', '03' + u8aToHex(salt).slice(2)),
    call(0, 'Directory.Activate'),
    call(0, 'Directory.Deliver', '01'),
    call(1, 'Registration.Grant', u8aToHex(salt).slice(2) + encode('(u32,u64)', [1, 1])),
  )
  assert.deepEqual((await root()).slice(3), [63, 23, [0, 0]])
  for (const role of [1, 2, 4]) {
    const desc = await read(role, 'Registration.Descriptor', '(H256,u8,H256,(u32,u64))')
    assert.deepEqual(desc, [u8aToHex(salt), role, address(0), [0, 0]])
  }
  const territory = await read(
    4,
    'GeographyView.Territory',
    '(u32,u64,u32,u64,u64,Vec<u64>)',
    '',
    5,
  )
  assert.equal(territory[0], 256)
  assert.equal(territory[1], 65536)
  assert.equal(territory[3], 108)
  assert.equal(territory[5].length, 12)
  const center = territory[5][0]
  const surface = (id) =>
    read(
      4,
      'WorldSurface.SurfaceAt',
      'Option<([i32;4],i32,u16,u8,bool,i8,i16,i16)>',
      encode('u64', id),
      3,
    )
  assert(await surface(center))
  assert.equal(await surface(center + 2), null)
  const sky = await read(
    1,
    'WorldSky.SkyAt',
    'Option<(u32,u64,(i32,i32,u8),u64,u8,u32,u32,bool)>',
    encode('(u64,Option<u32>)', [center, null]),
    2,
  )
  assert.equal(sky, null)
  const edition = await read(
    2,
    'WorldCatalog.TypeAt',
    'Option<(u32,H256)>',
    encode('(u32,u32)', [1, 24]),
    2,
  )
  assert.equal(edition[0], 0)
  record({ kind: 'checked', abi, territory, edition, partial: true })
})
