import { hexToU8a, u8aToHex } from '@polkadot/util'
import { quantities, type LimitSchedule, type LimitVersion } from './foundationLimits.js'
import type { World } from './councilTypes.js'

function check(ok: unknown): asserts ok {
  if (!ok) throw Error('WORLD_LIMITS')
}
export function subject(schedule: LimitSchedule) {
  const { parent, start, values } = schedule
  check(
    Number.isSafeInteger(parent) &&
      parent > 0 &&
      parent < 0xffffffff &&
      Number.isSafeInteger(start) &&
      start > 0 &&
      start <= 0xffffffff,
  )
  const bytes = new Uint8Array(32)
  const view = new DataView(bytes.buffer)
  view.setUint32(0, parent, true)
  view.setUint32(4, start, true)
  bytes.set(quantities(values).slice(0, 3), 8)
  view.setUint16(11, values.buy, true)
  view.setUint16(13, values.steps, true)
  return u8aToHex(bytes)
}
export function decodeLimits(manifest: string): LimitSchedule {
  check(/^0x[0-9a-f]{64}$/.test(manifest))
  const bytes = hexToU8a(manifest)
  const view = new DataView(bytes.buffer, bytes.byteOffset, 32)
  const value = {
    parent: view.getUint32(0, true),
    start: view.getUint32(4, true),
    values: { survey: bytes[8]!, entries: bytes[9]!, players: bytes[10]!, buy: view.getUint16(11, true), steps: view.getUint16(13, true) },
  }
  check(subject(value) === manifest)
  return value
}
export function checkedLimits(w: World, schedule: LimitSchedule | undefined, extra = 0) {
  const status = w.limits
  check(schedule && status && !status.next && w.limitNotice && w.capabilities?.management)
  check(
    schedule.parent === status.current.version && schedule.start > w.gear + w.limitNotice + extra,
  )
  check(quantities(status.current.values).join() !== quantities(schedule.values).join())
  return subject(schedule)
}
export function matchesLimit(
  schedule: LimitSchedule,
  decision: string | undefined,
  row: LimitVersion | null,
) {
  return (
    !!row &&
    !!decision &&
    row.decision === decision &&
    row.version === schedule.parent + 1 &&
    row.start === schedule.start &&
    quantities(row.values).join() === quantities(schedule.values).join()
  )
}
