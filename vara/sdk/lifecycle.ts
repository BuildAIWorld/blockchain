import { residentHeaders } from './genesisHeaders.js'
import { verifyCatalog } from './catalog.js'
import { verifyRegistration } from './worldRegistry.js'
import { ledger, moduleSchemas } from './protocol.js'
import { query, type Registry } from './registry.js'
import { u8aToHex } from '@polkadot/util'

export const emptyAddress = '0x' + '00'.repeat(32)
type Module = [number, string, string, number, number, number, number, string | null, string | null]
type State = [
  number,
  number,
  string,
  string,
  [number, number, number, string][],
  [string, string, string, number, number, number] | null,
  [number, string] | null,
]

export async function lifecycle(reg: Registry, at: string) {
  const [phase, height, emergency, governance, pauses, notice, archive] = (await query(
    reg,
    ledger(reg).Lifecycle,
    at,
    '(u8,u32,H256,H256,Vec<(u8,u32,u32,Text)>,Option<(H256,H256,H256,u32,u32,u32)>,Option<(u32,H256)>)',
  )) as State
  if (phase > 3 || (phase === 3) !== !!archive || (phase !== 0 && !notice))
    throw Error('WORLD_PHASE')
  return {
    phase,
    height,
    emergency,
    governance,
    notice,
    archive,
    pauses: pauses.map(([module, start, end, reason]) => ({ module, start, end, reason })),
  }
}

export function checkModule(state: Awaited<ReturnType<typeof lifecycle>>, module: number) {
  if (state.phase === 3 || (state.phase === 2 && module !== 0)) throw Error('WORLD_READ_ONLY')
  if (state.pauses.some((p) => p.module === module && state.height < p.end))
    throw Error('MODULE_PAUSED')
}

export function validateModules(
  rows: Module[],
  program: string,
  birth: string,
  codes: readonly string[],
  height: number,
  next: string | null,
  deployment = 11,
) {
  const schemas = moduleSchemas(deployment)
  if (
    !schemas ||
    rows.length !== 2 ||
    program === birth ||
    [program, birth].some((id) => !/^0x[0-9a-f]{64}$/.test(id) || id === emptyAddress) ||
    codes.length !== 2 ||
    codes[0] === codes[1] ||
    rows[0]?.[6] !== rows[1]?.[6]
  )
    throw Error('WORLD_MODULES')
  rows.forEach(([kind, id, code, version, schema, permission, start, previous, successor], i) => {
    if (
      kind !== i + 1 ||
      id !== [program, birth][i] ||
      code !== codes[i] ||
      !/^0x[0-9a-f]{64}$/.test(code) ||
      code === emptyAddress ||
      version !== deployment ||
      schema !== schemas[i] ||
      permission !== kind ||
      !start ||
      start > height ||
      previous !== null ||
      successor !== (i === 0 ? next : null)
    )
      throw Error('WORLD_MODULES')
  })
}

export async function verifyModules(
  reg: Registry,
  at: string,
  birth: string,
  pins: readonly string[],
  roles: readonly string[] = [emptyAddress, emptyAddress],
) {
  const state = await lifecycle(reg, at)
  if (state.emergency !== roles[0] || state.governance !== roles[1])
    throw Error('WORLD_AUTHORITIES')
  const rows = (await query(
    reg,
    ledger(reg).Modules,
    at,
    'Vec<(u8,H256,H256,u16,u16,u8,u32,Option<H256>,Option<H256>)>',
  )) as Module[]
  validateModules(
    rows,
    reg.program,
    birth,
    pins,
    state.height,
    state.archive ? state.notice![0] : null,
    reg.deployment ?? 12,
  )
  const view = await reg.api.at(at)
  const programs = rows.map(([, id, code]) => [id, code] as const)
  // validateModules already rejected unknown deployment versions.
  const version = reg.deployment ?? 12
  if (version >= 13)
    programs.push(await verifyRegistration(reg, at, birth, pins, roles, rows[0]![6]))
  if (reg.root?.charter) {
    if (version !== 23) throw Error('WORLD_CHARTER')
    programs.push(reg.root.charter.bond)
  }
  if (version >= 14) await verifyCatalog(reg, at, birth)
  if (version >= 15) {
    const [[chain, origin], version, kind, limit] = (await query(
      reg,
      residentHeaders.IdentityInfo,
      at,
      '((H256,H256),u16,u32,u32)',
      0,
      3,
    )) as [[string, string], number, number, number]
    if (
      chain !== reg.api.genesisHash.toHex() ||
      origin !== reg.program ||
      version !== 1 ||
      kind !== 1 ||
      limit !== 120
    )
      throw Error('WORLD_IDENTITY')
  }
  for (const [id, code] of programs) {
    const result = await view.query.gearProgram!.programStorage!(id)
    const data = result.toJSON() as {
      active?: { codeId: string; state?: { initialized: null } }
    } | null
    if (data?.active?.codeId !== code || data.active.state?.initialized !== null)
      throw Error('WORLD_CODE')
  }
  return rows
}

export async function protection(reg: Registry, at: string, token: number) {
  const [revision, guard, change, ready] = (await query(
    reg,
    ledger(reg).Protection + u8aToHex(reg.api.createType('u64', token).toU8a()).slice(2),
    at,
    '(u64,Option<(H256,u32)>,Option<(H256,u32,u32,u32)>,Option<u32>)',
  )) as [
    string | number,
    [string, number] | null,
    [string, number, number, number] | null,
    number | null,
  ]
  return { revision: BigInt(revision), guard, change, ready }
}

// Read-only handoff evidence. Never select a writer based on a notice alone.
export interface ArchiveClaim {
  network: string
  source: string
  birth: string
  codes: readonly [string, string]
  emergency: string
  governance: string
  successor: string
  successorCode: string
  proposal: string
  digest: string
  height: number
}
export function checkArchive(state: Awaited<ReturnType<typeof lifecycle>>, claim: ArchiveClaim) {
  const { archive, notice } = state
  if (
    state.phase !== 3 ||
    !archive ||
    !notice ||
    state.governance === emptyAddress ||
    claim.governance !== state.governance ||
    claim.emergency !== state.emergency ||
    [claim.source, claim.birth, claim.governance, claim.emergency, emptyAddress].includes(
      claim.successor,
    ) ||
    notice[0] !== claim.successor ||
    notice[1] !== claim.successorCode ||
    notice[2] !== claim.proposal ||
    notice[4] !== notice[3] + 12 ||
    notice[5] !== notice[4] + 1200 ||
    archive[0] < notice[4] ||
    archive[0] >= notice[5] ||
    archive[0] > state.height ||
    archive[0] !== claim.height ||
    archive[1] !== claim.digest
  )
    throw Error('INVALID_ARCHIVE')
}
export async function verifyArchive(reg: Registry, claim: ArchiveClaim) {
  if (reg.api.genesisHash.toHex() !== claim.network || reg.program !== claim.source)
    throw Error('WORLD_ID')
  const at = (await reg.api.rpc.chain.getFinalizedHead()).toHex()
  const state = await lifecycle(reg, at)
  checkArchive(state, claim)
  await verifyModules(reg, at, claim.birth, claim.codes, [claim.emergency, claim.governance])
  if ((await query(reg, ledger(reg).Checkpoint, at, 'Option<H256>')) !== claim.digest)
    throw Error('ARCHIVE_DIGEST')
  return { at, height: claim.height, digest: claim.digest }
}
