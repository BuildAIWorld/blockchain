import { catalogHeaders as h } from './genesisHeaders.js'
import { selectionHeaders } from './birthHeaders.js'
import { query, type Registry } from './registry.js'

export type Edition = { revision: number; digest: string }

function read<T>(reg: Registry, at: string, header: string, type: string, args = '') {
  if (
    reg.deployment !== 14 &&
    reg.deployment !== 15 &&
    reg.deployment !== 16 &&
    reg.deployment !== 17 &&
    reg.deployment !== 18 &&
    reg.deployment !== 19 &&
    reg.deployment !== 20 &&
    reg.deployment !== 22 &&
    reg.deployment !== 23
  )
    throw Error('UNSUPPORTED_DEPLOYMENT')
  return query(reg, header + args, at, type, 0, 2) as Promise<T>
}

function key(reg: Registry, ...ids: number[]) {
  return ids
    .map((id) => {
      if (!Number.isInteger(id) || id < 0 || id > 0xffffffff) throw Error('CATALOG_ID')
      return reg.api.createType('u32', id).toHex(true).slice(2)
    })
    .join('')
}

export async function namespace(reg: Registry, at: string, category: number) {
  const row = await read<[string, number, number] | null>(
    reg,
    at,
    h.Namespace,
    'Option<(H256,u32,u32)>',
    key(reg, category),
  )
  if (!row) return null
  const [publisher, grant, count] = row
  return { publisher, grant, count }
}

export async function typeAt(
  reg: Registry,
  at: string,
  category: number,
  id: number,
): Promise<Edition | null> {
  const row = await read<[number, string] | null>(
    reg,
    at,
    h.TypeAt,
    'Option<(u32,H256)>',
    key(reg, category, id),
  )
  return row && { revision: row[0], digest: row[1] }
}

export async function editionOf(
  reg: Registry,
  at: string,
  category: number,
  id: number,
  revision: number,
) {
  const row = await read<[string, string, number, number] | null>(
    reg,
    at,
    h.EditionOf,
    'Option<(H256,H256,u32,u32)>',
    key(reg, category, id, revision),
  )
  return row && { digest: row[0], publisher: row[1], grant: row[2], block: row[3] }
}

export async function birthEdition(reg: Registry, at: string, serial: number | bigint) {
  if (
    (typeof serial === 'number' && !Number.isSafeInteger(serial)) ||
    serial <= 0 ||
    serial > 0xffffffffffffffffn
  )
    throw Error('RESIDENT_ID')
  const row = await read<[number, number, string] | null>(
    reg,
    at,
    h.BirthEdition,
    'Option<(u32,u32,H256)>',
    reg.api.createType('u64', serial).toHex(true).slice(2),
  )
  return row && { model: row[0], revision: row[1], digest: row[2] }
}

export function matchesEdition(head: Edition | null, selected?: Edition) {
  if (!head) return false
  if (head.revision === 0)
    return (
      /^0x[a-f0-9]{64}$/.test(head.digest) &&
      head.digest !== '0x' + '00'.repeat(32) &&
      (!selected || (selected.revision === 0 && selected.digest === head.digest))
    )
  return selected?.revision === head.revision && selected.digest === head.digest
}

export async function verifyCatalog(reg: Registry, at: string, birth: string) {
  const [[[network, origin], version, legacy, last], people, [world, entry]] = await Promise.all([
    read<[[string, string], number, number, number]>(
      reg,
      at,
      h.CatalogInfo,
      '((H256,H256),u16,u32,u32)',
    ),
    namespace(reg, at, 1),
    read<[string, string]>(
      { ...reg, program: birth },
      at,
      selectionHeaders.EditionBinding,
      '(H256,H128)',
    ),
  ])
  if (
    network !== reg.api.genesisHash.toHex() ||
    origin !== reg.program ||
    version !== (reg.deployment === 20 || reg.deployment === 23 ? 2 : 1) ||
    legacy !== 24 ||
    last < 9 ||
    !people ||
    people.count < legacy ||
    world !== origin ||
    entry !== h.EnrollEdition
  )
    throw Error('WORLD_CATALOG')
}
