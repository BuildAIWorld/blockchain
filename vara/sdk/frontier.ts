// Pure planning on a single finalized snapshot. No wallet or network access.
import { worldId, worldPoint } from './worldGrid.js'

export type TravelMap = ReadonlyMap<number, bigint> // entry cost in native base units
export type Destination = { to: number } | { targets: readonly number[] }
const directions = [
  [-1, 0],
  [1, 0],
  [0, -1],
  [0, 1],
] as const
function adjacent(id: number) {
  const { x, z } = worldPoint(id)
  return directions.map(([dx, dz]) => {
    const a = x + dx,
      b = z + dz
    return a < -524288 || a >= 524288 || b < -524288 || b >= 524288 ? -1 : worldId(a, b)
  })
}
export function entryFee(elevation: number, base = 100_000_000n) {
  // Temporary v1 elevation mapping until the v2 biome table is frozen.
  if (!Number.isInteger(elevation) || elevation < -3 || elevation > 4 || base <= 0n)
    throw Error('FARE')
  return (
    base *
    BigInt(elevation <= -2 ? 8 : elevation <= 0 ? 5 : elevation <= 2 ? 1 : elevation === 3 ? 3 : 5)
  )
}
function cost(map: TravelMap, id: number) {
  const value = map.get(id)
  if (value === undefined || value <= 0n) throw Error('UNKNOWN_STEP')
  return value
}
export function quoteRoute(map: TravelMap, start: number, path: readonly number[]) {
  if (path[0] !== start) throw Error('STALE_START')
  worldPoint(start)
  cost(map, start)
  let fare = 0n
  const packed = new Uint8Array(Math.ceil((path.length - 1) / 4))
  for (let i = 0; i < path.length - 1; i++) {
    const next = path[i + 1]!
    const dir = adjacent(path[i]!).indexOf(next)
    if (dir < 0 || next < 0) throw Error('NOT_ADJACENT')
    fare += cost(map, next)
    packed[i >> 2] = packed[i >> 2]! | (dir << ((i % 4) * 2))
  }
  return { path, fare, packed, steps: path.length - 1 }
}
export function replayRoute(start: number, steps: number, packed: Uint8Array) {
  worldPoint(start)
  if (
    !Number.isSafeInteger(steps) ||
    steps < 0 ||
    packed.length !== Math.ceil(steps / 4) ||
    (steps % 4 && packed.at(-1)! >> ((steps % 4) * 2))
  )
    throw Error('ROUTE_ENCODING')
  const path = [start]
  for (let i = 0; i < steps; i++) {
    const next = adjacent(path[i]!)[(packed[i >> 2]! >> ((i % 4) * 2)) & 3]!
    if (next < 0) throw Error('COORDINATE')
    path.push(next)
  }
  return path
}

type Visit = { id: number; fare: bigint; steps: number; previous?: number }
function before(a: Visit, b: Visit) {
  return a.fare !== b.fare ? a.fare < b.fare : a.steps !== b.steps ? a.steps < b.steps : a.id < b.id
}
class Queue {
  items: Visit[] = []
  push(v: Visit) {
    const q = this.items
    let i = q.length
    while (i > 0) {
      const parent = (i - 1) >> 1
      if (!before(v, q[parent]!)) break
      q[i] = q[parent]!
      i = parent
    }
    q[i] = v
  }
  pop() {
    const q = this.items,
      first = q[0]!,
      last = q.pop()!
    if (q.length) {
      let i = 0
      while (2 * i + 1 < q.length) {
        let j = 2 * i + 1
        if (j + 1 < q.length && before(q[j + 1]!, q[j]!)) j++
        if (!before(q[j]!, last)) break
        q[i] = q[j]!
        i = j
      }
      q[i] = last
    }
    return first
  }
}

// open is the chain's four-neighbour frontier, never the bounding rectangle.
export function planRoute(
  map: TravelMap,
  start: number,
  destination: Destination,
  open: ReadonlySet<number>,
) {
  cost(map, start)
  const goals = new Set<number>()
  if ('to' in destination) {
    cost(map, destination.to)
    goals.add(destination.to)
  } else {
    const ids = destination.targets
    if (
      !ids.length ||
      ids.length > 4 ||
      new Set(ids).size !== ids.length ||
      ids.some((id) => !open.has(id) || map.has(id))
    )
      throw Error('INVALID_TARGETS')
    const edges = ids.map(adjacent)
    for (const id of edges[0]!)
      if (id >= 0 && map.has(id) && edges.every((ns) => ns.includes(id))) goals.add(id)
    if (!goals.size) throw Error('SPLIT_BATCH')
  }
  const queue = new Queue(),
    best = new Map<number, Visit>()
  function relax(v: Visit) {
    const known = best.get(v.id)
    if (known && !before(v, known)) return
    best.set(v.id, v)
    queue.push(v)
  }
  relax({ id: start, steps: 0, fare: 0n })
  while (queue.items.length) {
    const v = queue.pop()
    if (best.get(v.id) !== v) continue
    if (goals.has(v.id)) {
      const path: number[] = []
      for (let id: number | undefined = v.id; id !== undefined; id = best.get(id)!.previous)
        path.push(id)
      return quoteRoute(map, start, path.reverse())
    }
    for (const id of adjacent(v.id)) {
      if (id >= 0 && map.has(id))
        relax({ id, previous: v.id, steps: v.steps + 1, fare: v.fare + cost(map, id) })
    }
  }
  throw Error('UNREACHABLE')
}

// Expected receipt for UI reconciliation. Only finalized chain events prove destruction.
export function travelBreakdown(
  fare: bigint,
  unit: bigint,
  count: number,
  outcome: 'invalidMove' | 'rejected' | 'registered' | 'expired' | { won: number },
) {
  const won = typeof outcome === 'object' ? outcome.won : 0
  if (
    fare < 0n ||
    unit <= 0n ||
    !Number.isInteger(count) ||
    count < 0 ||
    count > 4 ||
    !Number.isInteger(won) ||
    won < 0 ||
    won > count
  )
    throw Error('INVALID_RECEIPT')
  const attached = fare + unit * BigInt(count)
  const travelDue = outcome === 'invalidMove' ? 0n : fare
  const pending = outcome === 'registered' ? unit * BigInt(count) : 0n
  const exploreDue = unit * BigInt(won)
  return {
    attached,
    travelDue,
    exploreDue,
    pending,
    refund: attached - travelDue - exploreDue - pending,
  }
}
