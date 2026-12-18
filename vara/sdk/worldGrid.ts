// Shared with contracts/genesis/src/grid.rs. Widening the map never renumbers v1 cells.
const stride = 2 ** 20,
  offset = stride / 2
export function worldId(x: number, z: number) {
  if (![x, z].every((n) => Number.isInteger(n) && n >= -offset && n < offset))
    throw Error('COORDINATE')
  return x >= -128 && x < 128 && z >= -128 && z < 128
    ? (z + 128) * 256 + x + 128
    : 65536 + (z + offset) * stride + x + offset
}
export function worldPoint(id: number) {
  const k = id - 65536
  const point =
    k < 0
      ? { x: (id % 256) - 128, z: Math.floor(id / 256) - 128 }
      : { x: (k % stride) - offset, z: Math.floor(k / stride) - offset }
  if (worldId(point.x, point.z) !== id) throw Error('NON_CANONICAL')
  return point
}
export function openFrontier(plots: readonly { id: number; x: number; z: number; mask: number }[]) {
  const known = new Set(plots.map((p) => p.id))
  const result: { x: number; z: number }[] = []
  for (const { x, z, mask } of plots) {
    const add = (bit: number, x: number, z: number) => {
      if (!(mask & bit)) return
      const id = worldId(x, z)
      if (known.has(id)) return
      known.add(id)
      result.push({ x, z })
    }
    add(1, x - 1, z)
    add(2, x + 1, z)
    add(4, x, z - 1)
    add(8, x, z + 1)
  }
  return result
}
