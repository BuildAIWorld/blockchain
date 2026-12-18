import {
  cryptoWaitReady,
  decodeAddress,
  encodeAddress,
  signatureVerify,
} from '@polkadot/util-crypto'
import type { IdentityProvider } from '@myaiworld/protocol'

// Normalize all SS58 prefixes to Vara before looking up the player's identity.
export function varaIdentity(genesis: string): IdentityProvider {
  return {
    network: 'vara',
    genesis,
    normalize(address) {
      const key = decodeAddress(address)
      if (key.length !== 32) throw Error('Invalid account')
      return encodeAddress(key, 137)
    },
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
