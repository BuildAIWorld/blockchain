import { decodeAddress } from '@polkadot/util-crypto'
import { onDev, submit } from './chain.mjs'

const address = process.argv[2]
if (!address || decodeAddress(address).length !== 32)
  throw Error('Expected a public wallet address')
await onDev(async ({ api, alice }) => {
  await submit(api.tx.balances.transferKeepAlive(address, 50n * 10n ** 12n), alice)
  console.log('DEV +50 TVARA', address)
})
