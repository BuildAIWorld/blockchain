import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { TypeRegistry } from '@polkadot/types'
import { residentHeaders } from '../sdk/genesisHeaders.js'
import { query, type Registry } from '../sdk/registry.js'

const codec = new TypeRegistry()
const ref = '((H256,H256),u32,u64,u64)'
const hash = (byte: string) => '0x' + byte.repeat(32)
const max = (1n << 64n) - 1n
const subject = [[hash('04'), hash('03')], 1, 0, max]

test('resident references and ConsumeProof match the full-width Rust fixtures', () => {
  const doc = readFileSync(
    new URL('../../../docs/development/vara-v15-abi.md', import.meta.url),
    'utf8',
  )
  const vectors = doc.match(/^0x[0-9a-f]+$/gm)
  const cases: [string, unknown][] = [
    [ref, subject],
    ['(' + ref + ',u64,H256,H256,(u32,u32))', [subject, max, hash('05'), hash('09'), [0, 1]]],
  ]
  assert.equal(vectors?.length, cases.length)
  cases.forEach(([type, value], i) => {
    const bytes = codec.createType(type, value).toU8a()
    assert.equal('0x' + Buffer.from(bytes).toString('hex'), vectors![i])
    assert.deepEqual(codec.createType(type, bytes).toU8a(), bytes)
  })
})

test('identity replies require route three, matching selector and exact length', async () => {
  const call = residentHeaders.ResidentOf
  const prefix = call.slice(0, 30)
  const bytes = codec
    .createType('(Option<' + ref + '>,Option<' + ref + '>)', [subject, null])
    .toU8a()
  const data = Buffer.from(bytes).toString('hex')
  const read = (payload: string) =>
    query(
      {
        api: codec,
        ws: { send: async () => ({ code: { Success: 'Manual' }, payload }) },
      } as unknown as Registry,
      call + hash('01').slice(2),
      hash('02'),
      '(Option<' + ref + '>,Option<' + ref + '>)',
      0,
      3,
    )
  const [current, original] = (await read(prefix + '0300' + data)) as [
    [unknown, number, number, string],
    null,
  ]
  assert.equal(BigInt(current[3]), max)
  assert.equal(original, null)
  await assert.rejects(read(prefix + '0200' + data), /Invalid contract reply/)
  await assert.rejects(
    read(residentHeaders.ProofOf.slice(0, 30) + '0300' + data),
    /Invalid contract reply/,
  )
  await assert.rejects(read(prefix + '0300' + data + '00'), /Invalid payload length/)
})
