import {
  cryptoWaitReady,
  decodeAddress,
  encodeAddress,
  signatureVerify,
} from '@polkadot/util-crypto'
import type { IdentityProvider } from '@myaiworld/protocol'

// Both an AccountId32 hex string and an SS58 alias identify the same Vara account.
export function varaAddress(address: string) {
  const key = decodeAddress(address)
  if (key.length !== 32) throw Error('Invalid account')
  return encodeAddress(key, 137)
}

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
