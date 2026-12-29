import { VARA_LOCAL } from './config.js'
import type { Foundation } from './foundation.js'
import type { ExplorerField } from './councilExplorerTypes.js'
import { point } from './foundationWire.js'
import { worldPoint } from './worldGrid.js'

function valid(ok: unknown, field: string): asserts ok {
  if (!ok) throw Error(`EXPLORER_INPUT:${field}`)
}

// Tuples and fixed arrays have no framing in SCALE. Expose their components
// separately; derive the world and the packed route rather than accepting bytes.
export function inputs(signature: string): ExplorerField[] {
  if (!signature) return []
  const flat = signature
    .replace(/key: (Key|\(ActorId, u128\))/, 'who: ActorId, nonce: u128')
    .replace('subject: ResidentRef', 'subject: u64')
    .replace('route: (u16, Vec<u8>)', 'route: route')
    .replace('plots: Vec<Point>', 'ids: plots')
    .replace(/(?:coordinates::)?Point/g,'u64')
    .replace('scope: (u8, u64)', 'kind: u8, index: u64')
    .replace('source: Option<MessageId>', 'source: H256')
    .replace('offsets: Vec<u16>', 'offsets: offsets')
    .replace('id: Id', 'plot: u64')
    .replace(
      'observation: ([i32; 4], i32, i32, u8, bool)',
      'c0: i32, c1: i32, c2: i32, c3: i32, altitude: i32, relief: i32, water: u8, shore: bool',
    )
    .replace(/ActorId|Hash|\[u8; 32\]/g, 'H256')
  return flat.split(', ').map((part) => {
    const [name, type] = part.split(': ')
    valid(
      name && type && /^(?:u8|u32|i32|u64|u128|H256|Option<u32>|bool|plots|offsets|route)$/.test(type),
      part,
    )
    const input =
      type === 'bool'
        ? 'boolean'
        : type === 'H256'
          ? 'account'
          : type === 'offsets' ? 'plots'
          : type === 'plots' || type === 'route'
            ? type
            : name === 'role'
              ? 'office'
              : 'integer'
    return {
      name,
      type: type as ExplorerField['type'],
      input,
      optional: type === 'Option<u32>',
      initial: ['before', 'after', 'start'].includes(name) ? '0' : '',
      maxLength: type === 'offsets' ? 319 : type === 'plots' ? 4096 : type === 'route' ? 4096 : type === 'H256' ? 66 : 40,
      numeric: type.startsWith('u') || type === 'Option<u32>',
    } satisfies ExplorerField
  })
}

function integer(text: string, field: string, low: bigint, high: bigint) {
  valid(/^(?:0|-?[1-9]\d{0,38})$/.test(text), field)
  const n = BigInt(text)
  valid(n >= low && n <= high, field)
  return n
}
function plot(text: string, field: string) {
  const n = Number(integer(text, field, 0n, (1n << 40n) + 65535n))
  try {
    worldPoint(n)
  } catch {
    throw Error(`EXPLORER_INPUT:${field}`)
  }
  return n
}

export function argumentsFor(
  client: Foundation,
  fields: readonly ExplorerField[],
  values: Record<string, string>,
) {
  valid(
    values &&
      typeof values === 'object' &&
      !Array.isArray(values) &&
      Object.keys(values).every((k) => fields.some((f) => f.name === k)),
    'fields',
  )
  return fields
    .map(({ name, type }) => {
      const text = Object.hasOwn(values, name)
        ? values[name]
        : type === 'Option<u32>'
          ? ''
          : undefined
      valid(typeof text === 'string', name)
      if (name === 'plot' || (name === 'start' && fields.some((f) => f.type === 'route'))) {
        return client.encode('(i32,i32)', point(plot(text, name)))
      }
      if (name === 'subject') {
        const token = integer(text, name, 1n, (1n << 64n) - 1n)
        return client.encode('((H256,H256),u32,u64,u64)', [
          [VARA_LOCAL, client.registry],
          1,
          0,
          token,
        ])
      }
      if (type === 'H256') {
        valid(/^0x[0-9a-fA-F]{64}$/.test(text), name)
        return name === 'source' ? client.encode('Option<H256>', /^0x0+$/.test(text) ? null : text) : client.encode(type, text)
      }
      if (type === 'Option<u32>') {
        return client.encode(type, text === '' ? null : integer(text, name, 0n, 0xffffffffn))
      }
      if (type === 'bool') {
        valid(text === 'true' || text === 'false', name)
        return client.encode(type, text === 'true')
      }
      if (type === 'offsets') {
        valid(text.length <= 319, name)
        const offsets = text.split(',').map(n => Number(integer(n.trim(), name, 0n, 4095n)))
        valid(offsets.length <= 64 && offsets.every((n, i) => !i || n > offsets[i - 1]!), name)
        return client.encode('Vec<u16>', offsets)
      }
      if (type === 'plots') {
        valid(text.length <= 4096, name)
        const ids = text.split(',')
        valid(ids.length <= 256, name)
        return client.encode(
          'Vec<(i32,i32)>',
          ids.map((id) => point(plot(id.trim(), name))),
        )
      }
      if (type === 'route') {
        valid(/^[WENS]{1,4096}$/i.test(text), name)
        const packed = Array<number>(Math.ceil(text.length / 4)).fill(0)
        for (const [i, step] of [...text.toUpperCase()].entries()) {
          const index = i >> 2
          packed[index] = packed[index]! | ('WENS'.indexOf(step) << (2 * (i % 4)))
        }
        return client.encode('(u16,Vec<u8>)', [text.length, packed])
      }
      const n =
        type === 'i32'
          ? integer(text, name, -2147483648n, 2147483647n)
          : integer(text, name, 0n, (1n << BigInt(type.slice(1))) - 1n)
      if (name === 'x' || name === 'y') valid(n >= -8192n && n < 8192n, name)
      if (/^c[0-3]$/.test(name) || name === 'altitude') valid(n >= -100000n && n <= 100000n, name)
      if (name === 'relief') valid(n >= 0n && n <= 100000n, name)
      if (name === 'water') valid(n <= 3n, name)
      if (name === 'role') valid(n === 1n || n === 2n, name)
      if (name === 'stage') valid(n >= 1n && n <= 3n, name)
      return client.encode(type, n)
    })
    .join('')
}
