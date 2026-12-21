import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { TypeRegistry } from '@polkadot/types'
import { u8aToHex } from '@polkadot/util'
import { birthHeaders, selectionHeaders } from '../sdk/birthHeaders.js'
import { matchesEdition, typeAt, birthEdition } from '../sdk/catalog.js'
import { birthPayload, validBirth } from '../sdk/birth.js'
import { interfaces, receiptV9 } from '../sdk/protocol.js'
import { validateModules } from '../sdk/lifecycle.js'
import type { Registry } from '../sdk/registry.js'

const codec = new TypeRegistry()
const encode = (type: string, data: unknown) =>
  u8aToHex(codec.createType(type, data).toU8a()).slice(2)
const scope = encode('(u32,u32)', [0, 1])
const profile = { model: 19, gender: 1, name: '北辰' }
const hash = (n: number) => '0x' + n.toString(16).padStart(64, '0')
const edition = { revision: 1, digest: hash(1) }

test('v13 SCALE examples independently encode and round trip with the SDK', () => {
  const doc = readFileSync(
    new URL('../../../docs/development/vara-v13-abi.md', import.meta.url),
    'utf8',
  )
  const fixtures = Array.from(doc.matchAll(/^0x([0-9a-f]+)$/gm), (m) => m[1])
  const birth = birthPayload(encode, birthHeaders.Born, '1', 55909, profile, 1, 101, scope)
  assert.equal(birth, birthHeaders.Born + fixtures[0])
  const rows: [string, unknown][] = [
    ['(u128,u64,Text,u32,u8,u32,u32,(u32,u32))', [1, 55909, '北辰', 19, 1, 1, 101, [0, 1]]],
    [
      '(u128,u64,Vec<u64>,(u64,u32),u32,u8,(u32,u32))',
      [(1n << 128n) - 1n, 1, [0, 55909], [2, 1], 101, 0, [0, 1]],
    ],
    ['(u32,u32,u32)', [0, 1, 42]],
    [receiptV9, [2, 2, 1, [0, 55909], 2000000000000, 0, 1]],
    [receiptV9, null],
  ]
  assert.equal(fixtures.length, rows.length)
  rows.forEach(([type, data], i) => {
    const hex = fixtures[i]!
    assert.equal(encode(type, data), hex)
    const decoded = codec.createType(type, Buffer.from(hex, 'hex'))
    assert.equal(decoded.encodedLength, hex.length / 2)
    assert.equal(u8aToHex(decoded.toU8a()), '0x' + hex)
  })
})

test('the legacy model count applies to unversioned births, new editions require explicit confirmation', () => {
  const modern = { ...profile, model: 25, edition }
  assert(!validBirth(modern))
  assert(validBirth(modern, 0xffffffff))
  assert(!matchesEdition({ revision: 0, digest: hash(0) }))
  const old = { revision: 0, digest: hash(1) }
  assert(matchesEdition(old))
  assert(matchesEdition(old, old))
  assert(!matchesEdition(null))
  assert(!matchesEdition(edition))
  assert(!matchesEdition(edition, { ...edition, digest: hash(2) }))
  assert(!matchesEdition(edition, { ...edition, revision: 2 }))
  assert(matchesEdition(edition, edition))
  const payload = birthPayload(encode, birthHeaders.Born, '1', 55909, modern, 1, 101, scope)
  assert.equal(
    payload,
    selectionHeaders.BornEdition +
      encode('(u128,u64,Text,u32,u8,u32,u32,(u32,u32),u32,H256)', [
        1,
        55909,
        '北辰',
        25,
        1,
        1,
        101,
        [0, 1],
        1,
        hash(1),
      ]),
  )
  for (const v of [8, 9, 11, 12, 13, 14]) {
    const header = interfaces(v).birth.Born
    const data = birthPayload(
      encode,
      header,
      '1',
      55909,
      profile,
      v >= 9 ? 1 : undefined,
      v >= 12 ? 101 : undefined,
      v >= 13 ? scope : '',
    )
    assert.equal(
      data,
      header +
        encode('(u128,u64,Text,u32,u8)', [1, 55909, '北辰', 19, 1]) +
        (v >= 9 ? '01000000' : '') +
        (v >= 12 ? '65000000' : '') +
        (v >= 13 ? scope : ''),
    )
  }
})

test('v14 refuses missing catalog support, invalid IDs and mismatched modules', async () => {
  const reg = { deployment: 13, api: codec } as unknown as Registry
  await assert.rejects(typeAt(reg, '', 1, 1), /UNSUPPORTED_DEPLOYMENT/)
  await assert.rejects(birthEdition(reg, '', 1n << 64n), /RESIDENT_ID/)
  const rows: Parameters<typeof validateModules>[0] = [
    [1, hash(1), hash(3), 14, 11, 1, 10, null, null],
    [2, hash(2), hash(4), 14, 4, 2, 10, null, null],
  ]
  const verify = () => validateModules(rows, hash(1), hash(2), [hash(3), hash(4)], 11, null, 14)
  verify()
  rows[0]![4] = 10
  assert.throws(verify, /WORLD_MODULES/)
})
