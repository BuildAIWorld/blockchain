import type { ApiPromise, WsProvider } from '@polkadot/api'
import { compactAddLength, hexToU8a, stringToU8a, u8aConcat, u8aToHex } from '@polkadot/util'
import type { Passport, PublicProfile } from '@myaiworld/protocol'
import { decodeProfile, encodeProfile, passportHash, messageLimit } from './passportCodes.js'
import { program as deployed } from './deployment.js'
import { headers } from './headers.js'

export interface Registry {
  root?: import('./worldRegistry.js').RegistryPin
  deployment?: number
  api: ApiPromise
  ws: WsProvider
  program: string
  owner: string
}

export const ids = ['aurora', 'solara'] as const
export const price = 10_000_000_000_000
export const unit = 10n ** 12n
export function amount(value: bigint) {
  return (
    (value / unit).toString() +
    (value % unit ? '.' + (value % unit).toString().padStart(12, '0').replace(/0+$/, '') : '')
  )
}

export function purchasePayload(country: number, input: PublicProfile, program = deployed) {
  const profile = encodeProfile(program, input)
  // Text values beginning with 0x must remain literal UTF-8 even if they look like hex.
  const text = (input: string) => compactAddLength(stringToU8a(input))
  if (![country, profile.avatar].every((n) => Number.isInteger(n) && n >= 0 && n <= 255))
    throw Error('Invalid u8')
  return u8aToHex(
    u8aConcat(
      hexToU8a(headers.Buy),
      Uint8Array.of(country),
      text(profile.name),
      Uint8Array.of(profile.avatar),
      text(profile.bio),
    ),
  )
}

// A Sails reply echoes the interface and method with the resolved service route.
export async function query(
  registry: Registry,
  payload: string,
  at: string,
  type: string,
  value = 0,
  route: 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15 | 16 = 1,
) {
  const { api, ws, program, owner } = registry
  const reply = await ws.send<{ code: { Success?: string }; payload: string; value: number }>(
    'gear_calculateReplyForHandle',
    [owner, program, payload, 50_000_000_000, value, at],
  )
  if (
    reply.code.Success !== 'Manual' ||
    !reply.payload.startsWith(payload.slice(0, 30) + route.toString(16).padStart(2, '0') + '00')
  )
    throw Error('Invalid contract reply')
  const bytes = hexToU8a('0x' + reply.payload.slice(34))
  const decoded = api.createType(type, bytes)
  if (decoded.encodedLength !== bytes.length) throw Error('Invalid payload length')
  return decoded.toJSON()
}

export async function readCountry(registry: Registry, index: number, at: string) {
  const data = await query(
    registry,
    headers.Country + u8aToHex(Uint8Array.of(index)).slice(2),
    at,
    'Option<(Text,Text,H256,H256,u128,u128)>',
  )
  if (!Array.isArray(data)) throw Error('Missing country')
  const [name, token, treasury, operator, cost, share] = data.map(String)
  const id = name?.toLowerCase()
  if (
    !name ||
    !id ||
    id !== ids[index] ||
    !token ||
    !cost ||
    !share ||
    BigInt(cost) !== BigInt(price) ||
    BigInt(share) * 5n !== BigInt(cost) * 4n
  )
    throw Error('Unexpected country terms')
  return {
    nativeSymbol: 'TVARA',
    id,
    name,
    token,
    passportContract: registry.program,
    issuerCode: index,
    messageLimit: messageLimit(registry.program),
    treasury,
    operator,
    price: amount(BigInt(cost)),
    treasuryShare: amount(BigInt(share)),
    operatorShare: amount(BigInt(cost) - BigInt(share)),
  }
}

export async function readPassport(
  registry: Registry,
  index: number,
  at: string,
): Promise<Passport | undefined> {
  const prefix = index.toString(16).padStart(2, '0')
  const data = await query(
    registry,
    headers.Passport + prefix + registry.owner.slice(2),
    at,
    'Option<(u32,u64,Text,u8,Text)>',
  )
  if (data === null) return
  if (!Array.isArray(data)) throw Error('Invalid record')
  const [serial, issuedAt, name, avatar, bio] = data
  if (
    typeof serial !== 'number' ||
    !Number.isSafeInteger(serial) ||
    serial < 1 ||
    serial > 0xffffffff
  )
    throw Error('Invalid serial')
  const number = u8aToHex(registry.api.createType('u32', serial).toU8a())
  const owner = await query(
    registry,
    headers.OwnerOf + prefix + number.slice(2),
    at,
    'Option<H256>',
  )
  if (owner !== registry.owner) throw Error('Invalid ownership')
  return {
    owner,
    serial,
    issuedAt: Number(issuedAt),
    hash: passportHash(registry.api.genesisHash.toHex(), registry.program, index, serial),
    ...decodeProfile(
      registry.program,
      { name: String(name), avatar: Number(avatar), bio: String(bio) },
      Number(issuedAt),
    ),
  }
}
