// Local runtime capability check only. No connection to Wilderness escrow.
import { onDev, submit } from './chain.mjs'
import assert from 'node:assert/strict'
import { unit } from '../dist/registry.js'

await onDev(async ({ api, alice, keyring }) => {
  const probe = keyring.addFromSeed(crypto.getRandomValues(new Uint8Array(32)))
  const value = unit / 100n
  await submit(api.tx.balances.transferKeepAlive(probe.address, 3n * unit), alice)
  try {
    const events = await submit(api.tx.balances.burn(value, true), probe)
    const burned = events.find((e) => e.section === 'balances' && e.method === 'Burned')
    assert(burned?.data[0].eq(probe.publicKey))
    assert.equal(burned.data[1].toBigInt(), value)
    console.log('DEV wallet burn only', burned.toHuman())
  } finally {
    await submit(api.tx.balances.transferAll(alice.address, false), probe)
  }
})
