// Build test bytes independently using the authoritative SCALE layout.
import { TypeRegistry } from '@polkadot/types'
import { point } from '../sdk/foundationWire.js'

const registry = new TypeRegistry()
export function packed(
  [id, found = 0, elevation = 1, until = 0, round = 0, initial = [0, 0]]: any[],
  [corners = [0, 0, 0, 0], , , , , , forest = 0, vein = 0]: any[] = [],
  habitat = [0, 0, 0],
  [trend = [0, 0, 0, 0], kind = 0, level, outlet]: any[] = [],
) {
  const water = kind === 6 ? 3 : Math.min(kind, 2)
  const bytes = registry
    .createType('(u64,u32,u32,[u8;2],i8,[i16;4],[i8;4],u8,i16,i16,(u8,u8,i16),u8,i16,u8,i16)', [
      found,
      until,
      round,
      initial,
      elevation,
      corners,
      trend,
      water,
      forest,
      vein,
      habitat,
      kind,
      level ?? -32768,
      outlet?.[0] ?? 255,
      outlet?.[1] ?? 0,
    ])
    .toHex()
  return [point(id), bytes]
}
