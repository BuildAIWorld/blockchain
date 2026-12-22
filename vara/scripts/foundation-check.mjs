import assert from 'node:assert/strict'
import { u8aToHex } from '@polkadot/util'
import { deploy } from './foundation-deploy.mjs'
import { buildPrograms } from './foundation-build.mjs'
import { withProjectNode } from './project-node.mjs'
import { record } from './measure.mjs'
const candidates = new Map([...buildPrograms()].filter(([role]) => [0, 1, 2, 4].includes(role)))
await withProjectNode(async (ctx) => {
  const { read, encode, call, batch, root, salt, abi, address, start } = await deploy(
    ctx,
    candidates,
    { partial: true },
  )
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
