import { u8aToHex } from '@polkadot/util'
import { decodeAddress, encodeAddress } from '@polkadot/util-crypto'

function accountBytes(value: string) {
  if (typeof value !== 'string' || !value || value.length > 66) throw Error('Invalid account')
  const bytes = decodeAddress(value)
  if (bytes.length !== 32) throw Error('Invalid account')
  return bytes
}

function toSS58(value: string) {
  return encodeAddress(accountBytes(value), 137)
}

function toHex(value: string) {
  return u8aToHex(accountBytes(value))
}

// Only use for known account fields. Hashes and program IDs can also occupy 32 bytes.
export const address = Object.freeze({
  toSS58,
  toHex,
  equals(a: string, b: string) {
    try {
      return toHex(a) === toHex(b)
    } catch {
      return false
    }
  },
  isValid(value: string) {
    try {
      accountBytes(value)
      return true
    } catch {
      return false
    }
  },
  shorten(value: string) {
    const full = toSS58(value)
    return full.slice(0, 6) + '…' + full.slice(-5)
  },
})
