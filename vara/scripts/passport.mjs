import { randomBytes } from 'node:crypto'
import assert from 'node:assert/strict'
import { u8aToHex } from '@polkadot/util'
import { onDev, submit } from './chain.mjs'
import { price, purchasePayload, readPassport, unit } from '../dist/registry.js'
import { receiptFor } from '../dist/passportReceipt.js'
import { program } from '../dist/deployment.js'

// Use a fresh development identity, never the player's wallet.
await onDev(async ({ api, ws, alice, aurora, solara, operator, keyring }) => {
  const buyer = keyring.addFromSeed(randomBytes(32))
  const registry = { api, ws, program, owner: u8aToHex(buyer.publicKey) }
  const head = async () => (await api.rpc.chain.getFinalizedHead()).toHex()
  const balances = async () => {
    const view = await api.at(await head())
    return Promise.all(
      [aurora, solara, operator, buyer].map(async (p) =>
        (await view.query.system.account(p.address)).data.free.toBigInt(),
      ),
    )
  }
  await submit(api.tx.balances.transferKeepAlive(buyer.address, 60n * unit), alice)
  const initial = await balances()
  const profile = { name: '雲 🌏', avatar: 16, bio: '0x4142' }
  const buy = async (country, value = price, fields = profile) => {
    const payload = purchasePayload(country, fields)
    const tx = api.tx.gear.sendMessage(program, payload, 5_000_000_000, value, true)
    const events = await submit(tx, buyer)
    assert(events.some((e) => e.method === 'MessageQueued'))
    return readPassport(registry, country, await head())
  }
  assert.equal(await readPassport(registry, 0, await head()), undefined)
  const book = await buy(0)
  assert(book?.issuedAt && book.serial > 0)
  const { name, avatar, bio, owner } = book
  assert.deepEqual({ name, avatar, bio, owner }, { ...profile, owner: registry.owner })
  assert.match(book.hash, /^0x[0-9a-f]{64}$/)
  const receipt = await receiptFor(registry, 0, book)
  assert(receipt.height > 0)
  assert.match(receipt.transaction, /^0x[0-9a-f]{64}$/)
  console.log('Aurora issued and verified', receipt.height)
  const paid = await balances()
  assert.deepEqual(
    paid.slice(0, 3).map((n, i) => n - initial[i]),
    [8n * unit, 0n, 2n * unit],
  )
  assert.deepEqual(await buy(0, price, { ...profile, name: 'duplicate' }), book)
  assert.equal(await buy(1, price / 2), undefined)
  assert.equal(await buy(2), undefined)
  assert.equal(await buy(1, price, { ...profile, name: ' ' }), undefined)
  const rejected = await balances()
  assert.deepEqual(rejected.slice(0, 3), paid.slice(0, 3))
  assert(paid[3] - rejected[3] < unit, 'Rejected orders should cost only network fees')
  console.log('Duplicate, underpayment, invalid country and invalid profile refunded')
  assert((await buy(1))?.serial > 0)
  assert.deepEqual(await readPassport(registry, 0, await head()), book)
  const final = await balances()
  assert.deepEqual(
    final.slice(0, 3).map((n, i) => n - initial[i]),
    [8n * unit, 8n * unit, 4n * unit],
  )
  console.log('Solara issued independently. Both treasuries and operator verified.')
})
