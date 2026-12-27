import { cryptoWaitReady, signatureVerify } from '@polkadot/util-crypto'
import type { IdentityProvider } from '@myaiworld/protocol'
import { address } from './address.js'

export const varaAddress = address.toSS58

export function varaIdentity(genesis: string): IdentityProvider {
  return {
    network: 'vara',
    genesis,
    normalize: varaAddress,
    async verify(address, message, signature) {
      if (!/^0x[\da-f]{128}(?:[\da-f]{2})?$/i.test(signature)) return false
      await cryptoWaitReady()
      try {
        const result = signatureVerify(message, signature, address)
        return result.isValid && (result.crypto === 'sr25519' || result.crypto === 'ed25519')
      } catch {
        return false
      }
    },
  }
}
