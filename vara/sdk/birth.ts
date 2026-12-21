import { selectionHeaders } from './birthHeaders.js'
import { compactAddLength, stringToU8a, u8aToHex } from '@polkadot/util'
export type Appearance = {
  name: string
  model: number
  gender: number
  edition?: import('./catalog.js').Edition
}

export function validBirth({ name, model, gender }: Appearance, maxModel = 24) {
  return (
    Number.isInteger(model) &&
    model >= 1 &&
    model <= maxModel &&
    Number.isInteger(gender) &&
    gender >= 0 &&
    gender <= 2 &&
    name === name.trim() &&
    [...name].length <= 24 &&
    /[\p{L}\p{N}]/u.test(name) &&
    !/[\p{Cc}\p{Cs}\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/u.test(name)
  )
}
// Preserve literal hex-looking names in SCALE strings.
export function encodedName(name: string) {
  return u8aToHex(compactAddLength(stringToU8a(name))).slice(2)
}

// Use the same flat terrain classes as Genesis. Only pass revealed plots.
export function isBirthplace(plot: { elevation: number }) {
  return plot.elevation === 1 || plot.elevation === 2
}

export function birthPayload(
  encode: (type: string, value: unknown) => string,
  legacyHeader: string,
  nonce: string,
  tile: number,
  profile: Appearance,
  rules: number | undefined,
  validBefore: number | undefined,
  scope: string,
) {
  const { name, model, gender, edition } = profile
  const pinned = edition && edition.revision > 0
  return (
    (pinned ? selectionHeaders.BornEdition : legacyHeader) +
    encode('(u128,u64)', [nonce, tile]) +
    encodedName(name) +
    encode('(u32,u8)', [model, gender]) +
    (rules === undefined ? '' : encode('u32', rules)) +
    (validBefore === undefined ? '' : encode('u32', validBefore)) +
    scope +
    (pinned ? encode('(u32,H256)', [edition.revision, edition.digest]) : '')
  )
}
