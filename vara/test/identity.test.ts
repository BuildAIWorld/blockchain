import { test } from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import {
  cryptoWaitReady,
  encodeAddress,
  sr25519PairFromSeed,
  sr25519Sign,
} from '@polkadot/util-crypto'
import { varaIdentity, VARA_LOCAL } from '../sdk/index.js'

test('Vara maps SS58 aliases to one account and verifies raw and wrapped messages', async () => {
  await cryptoWaitReady()
  const pair = sr25519PairFromSeed(randomBytes(32))
  const id = varaIdentity(VARA_LOCAL)
  const address = id.normalize(encodeAddress(pair.publicKey, 42))
  assert.equal(address, encodeAddress(pair.publicKey, 137))
  assert.equal(id.normalize('0x' + Buffer.from(pair.publicKey).toString('hex')), address)
  assert.throws(() => id.normalize('0x' + 'aa'.repeat(20)))
  assert.throws(() => id.normalize('invalid'))
  const message = 'MyAIWorld | login'
  for (const raw of [message, '<Bytes>' + message + '</Bytes>']) {
    const signature = '0x' + Buffer.from(sr25519Sign(Buffer.from(raw), pair)).toString('hex')
    assert.equal(await id.verify(address, message, signature), true)
    assert.equal(await id.verify(address, message + '!', signature), false)
  }
  assert.equal(await id.verify(address, message, '0xbad'), false)
})
