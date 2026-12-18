import { hexToU8a, stringToU8a, u8aConcat } from '@polkadot/util'
import { blake2AsHex } from '@polkadot/util-crypto'
import type { PublicProfile } from '@myaiworld/protocol'

// The first immutable DEV deployment accepts only 0..3. Its land and gathering
// programs depend on this exact address. New programs store the u8 directly.
export const legacyIssuer = '0xab191979f6b455d1ecb489f05d80551095883d05ac3ad275956de13b168dce1c'
const prefix = '@maw/1/'
const legacyMarker = 3
// Timestamp of the last finalized DEV snapshot before reserving the extension prefix.
const legacyThrough = 1_797_598_656_005
export const messageLimit = (program: string) => (program === legacyIssuer ? 150 : 160)

export function encodeProfile(program: string, profile: PublicProfile): PublicProfile {
  const { avatar, bio } = profile
  if (!Number.isInteger(avatar) || avatar < 0 || avatar > 255) throw Error('Invalid u8')
  if (program !== legacyIssuer || (avatar <= 3 && !bio.startsWith(prefix))) return profile
  const packed = prefix + avatar.toString(16).padStart(2, '0') + ':' + bio
  if (Array.from(packed).length > 160) throw Error('Message too long')
  return { ...profile, avatar: legacyMarker, bio: packed }
}
export function decodeProfile(
  program: string,
  profile: PublicProfile,
  issuedAt: number,
): PublicProfile {
  // V1 records predating the extension always retain their original free text.
  if (program !== legacyIssuer || issuedAt <= legacyThrough || profile.avatar !== legacyMarker)
    return profile
  const tag = /^@maw\/1\/([0-9a-f]{2}):/.exec(profile.bio)
  if (!tag) return profile
  return { ...profile, avatar: parseInt(tag[1]!, 16), bio: profile.bio.slice(tag[0].length) }
}

export function passportHash(genesis: string, program: string, country: number, serial: number) {
  if (
    ![genesis, program].every((k) => /^0x[0-9a-f]{64}$/i.test(k)) ||
    !Number.isInteger(country) ||
    country < 0 ||
    country > 255 ||
    !Number.isInteger(serial) ||
    serial < 1 ||
    serial > 0xffffffff
  )
    throw Error('Invalid passport key')
  const number = new Uint8Array(4)
  new DataView(number.buffer).setUint32(0, serial, true)
  return blake2AsHex(
    u8aConcat(
      stringToU8a('MyAIWorld/Passport/v1'),
      hexToU8a(genesis),
      hexToU8a(program),
      Uint8Array.of(country),
      number,
    ),
    256,
  )
}
