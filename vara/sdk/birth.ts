import { compactAddLength, stringToU8a, u8aToHex } from '@polkadot/util'
export type Appearance = { name: string; model: number; gender: number }

export function validBirth({ name, model, gender }: Appearance) {
  return (
    Number.isInteger(model) &&
    model >= 1 &&
    model <= 24 &&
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
