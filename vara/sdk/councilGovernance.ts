import { blake2AsHex } from '@polkadot/util-crypto'
import { hexToU8a, stringToU8a, u8aConcat, u8aToHex } from '@polkadot/util'
import type { Registry } from './registry.js'
import { query } from './registry.js'
import type { Change, Motion, Office, Pin, World } from './councilTypes.js'
import {
  governanceHeaders as g,
  officeHeaders as o,
  reviewHeaders,
  admissionHeaders,
} from './worldRegistryHeaders.js'
import { tradeHeaders } from './genesisHeaders.js'

export const encode = (reg: Registry, type: string, value: unknown) =>
  u8aToHex(reg.api.createType(type, value).toU8a()).slice(2)

function key(reg: Registry, id: number) {
  if (!Number.isSafeInteger(id) || id < 1) throw Error('BAD_ID')
  return encode(reg, 'u64', id)
}
export function workshop(pin: Pin) {
  const salt = blake2AsHex(
    u8aConcat(stringToU8a('MAW/Issuer/v1'), hexToU8a(pin.root.origin), Uint8Array.of(1, 0, 0, 0)),
  )
  const address = blake2AsHex(
    u8aConcat(stringToU8a('program_from_user'), hexToU8a(pin.workshopCode), hexToU8a(salt)),
  )
  return { salt, address }
}

type Authority = { offices: Office[]; stage: number; delivery: number; approved: string }
const preimageType =
  '((H256,H256,H256),u64,u8,H256,(H256,H256,H256,(u32,u32,u32),[u64;2],u64,bool,bool),(u32,u32),(H256,u32),H256,u32,u8,u32,u32,u32,u32)'

export function governanceReader(reg: Registry, pin: Pin) {
  const root = { ...reg, program: pin.root.address }
  const { salt, address } = workshop(pin)
  async function authority(at: string): Promise<Authority> {
    async function current(role: number) {
      const row = (await query(
        root,
        o.Current + encode(reg, 'u8', role),
        at,
        'Option<(H256,u32,Option<u64>,u64)>',
        0,
        7,
      )) as [string, number, number | null, number] | null
      if (!row) return null
      const [holder, epoch, pending, latest] = row
      return { role, holder, epoch, pending, latest }
    }
    const [mandate, tech, lead] = await Promise.all([
      query(
        root,
        g.Mandate,
        at,
        'Option<(H256,[H256;2],H256,H256,u32,u8,u32,H256,u32)>',
        0,
        5,
      ) as Promise<
        [string, string[], string, string, number, number, number, string, number] | null
      >,
      current(1),
      current(2),
    ])
    if (
      !mandate ||
      !tech ||
      tech.holder !== mandate[3] ||
      tech.epoch !== mandate[4] ||
      (mandate[5] === 1) !== !!lead
    )
      throw Error('OFFICE')
    return {
      offices: lead ? [tech, lead] : [tech],
      stage: mandate[5],
      delivery: mandate[6],
      approved: mandate[7],
    }
  }
  async function change(at: string, id: number): Promise<Change | null> {
    const row = (await query(
      root,
      o.Change + key(reg, id),
      at,
      'Option<(u8,H256,H256,u32,bool,u32,u32,u8,u32)>',
      0,
      7,
    )) as [number, string, string, number, boolean, number, number, number, number] | null
    if (!row) return null
    const [role, from, to, epoch, resign, ready, until, result, block] = row
    return { id, role, from, to, epoch, resign, ready, until, result, at: block }
  }
  async function motion(at: string, id: number, current?: Authority): Promise<Motion | null> {
    const original = (await query(
      root,
      reviewHeaders.Preimage + key(reg, id),
      at,
      'Option<(H256,Vec<u8>)>',
      0,
      6,
    )) as [string, string] | null
    if (!original) return null
    const [digest, body] = original
    const prefix = stringToU8a('MAW/Gov/v2')
    const bytes = hexToU8a(body)
    if (blake2AsHex(bytes) !== digest || !prefix.every((byte, i) => bytes[i] === byte))
      throw Error('DIGEST')
    const decoded = reg.api.createType(preimageType, bytes.slice(prefix.length))
    const args = decoded.toJSON() as unknown as [
      string[],
      number,
      number,
      string,
      unknown[],
      number[],
      [string, number],
      string,
      number,
      number,
      number,
      number,
      number,
      number,
    ]
    const row = (await query(
      root,
      g.Motion + digest.slice(2),
      at,
      'Option<(u8,H256,u32,u8,u32,u32,Option<H256>,Vec<H256>,Vec<(u64,H256,u64,u32)>,u32)>',
      0,
      5,
    )) as
      | [number, string, number, number, number, number, string | null, string[], unknown[], number]
      | null
    if (!row) throw Error('MOTION')
    const [
      action,
      manifest,
      techEpoch,
      stage,
      until,
      ready,
      technical,
      approvals,
      votes,
      executed,
    ] = row
    const expected = [
      [pin.network, reg.program, root.program],
      id,
      action,
      manifest,
      [pin.workshopCode, salt, address, [10, 1, 1], [2, 0], 2, false, false],
      [1, 1],
      args[6],
      args[7],
      techEpoch,
      stage,
      until - 100,
      until,
      6,
      16,
    ]
    if (body !== u8aToHex(prefix) + encode(reg, preimageType, expected)) throw Error('PREIMAGE')
    const { offices, stage: active, delivery } = current ?? (await authority(at))
    const [tech, lead] = offices
    const stale =
      !executed &&
      (stage !== active ||
        (stage === 1 && (args[6][0] !== lead?.holder || args[6][1] !== lead?.epoch)) ||
        (action !== 2 && (tech?.epoch !== techEpoch || tech.holder !== args[7])) ||
        (action === 1 && until - 100 < delivery))
    return {
      id,
      digest,
      body,
      action,
      manifest,
      code: pin.workshopCode,
      shop: address,
      opened: until - 100,
      techEpoch,
      g1Epoch: args[6][1],
      stage,
      until,
      ready,
      technical,
      approvals,
      votes: votes.length,
      executed,
      stale,
    }
  }
  async function snapshot(at: string): Promise<World['governance']> {
    const issuer = key(reg, 1)
    const [auth, last, proposal, grant] = await Promise.all([
      authority(at),
      query(root, g.Latest, at, 'Option<(u64,H256)>', 0, 5) as Promise<[number, string] | null>,
      query(
        root,
        admissionHeaders.Proposal + issuer,
        at,
        'Option<(H256,H256,H256,(u32,u32,u32),[u64;2],u64,bool,bool)>',
        0,
        4,
      ) as Promise<[string, string, string, unknown, unknown, number, boolean, boolean] | null>,
      query(
        reg,
        tradeHeaders.Issuer + issuer,
        at,
        'Option<((H256,(u32,u32,u32),[u64;2],u64),u64,u64,u32,u32)>',
        0,
        5,
      ) as Promise<[[string, unknown, unknown, number], number, number, number, number] | null>,
    ])
    if (
      !last ||
      (proposal &&
        (proposal[0] !== pin.workshopCode || proposal[1] !== salt || proposal[2] !== address)) ||
      (grant && JSON.stringify(grant[0]) !== JSON.stringify([address, [10, 1, 1], [2, 0], 2]))
    )
      throw Error('ISSUER')
    const [latest, latestDigest] = last
    const latestChange = auth.offices[0]!.latest
    const missing: number[] = []
    async function page<T>(
      n: number,
      load: (i: number) => Promise<T | null>,
      extra: number[] = [],
    ) {
      const ids = Array.from(
        new Set([...Array.from({ length: Math.min(n, 5) }, (_, i) => n - i), ...extra]),
      )
      const rows = await Promise.all(
        ids.map(async (id) => {
          const entry = await load(id).catch(() => null)
          if (!entry) missing.push(id)
          return entry
        }),
      )
      return rows.filter((row): row is NonNullable<typeof row> => row !== null)
    }
    const [motions, changes] = await Promise.all([
      page(latest, (id) => motion(at, id, auth)),
      page(
        latestChange,
        (id) => change(at, id),
        auth.offices.flatMap((x) => (x.pending ? [x.pending] : [])),
      ),
    ])
    if (latest && motions[0]?.id === latest && motions[0].digest !== latestDigest)
      throw Error('LATEST')
    return {
      ...auth,
      latest,
      latestDigest,
      latestChange,
      workshop: address,
      bound: !!proposal?.[6],
      revoked: !!proposal?.[7],
      activated: grant?.[3] ?? 0,
      stopped: grant?.[4] ?? 0,
      motions,
      changes,
      missing,
    }
  }
  return { change, motion, snapshot }
}
