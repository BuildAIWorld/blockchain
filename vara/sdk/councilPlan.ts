import { mapAbi } from './foundationTiles.js'
import type { SubmittableExtrinsic } from '@polkadot/api/types'
import { sortAddresses } from '@polkadot/util-crypto'
import type { Registry } from './registry.js'
import { amount } from './registry.js'
import { parseValue } from './councilManagement.js'
import { foundationTerms, type CouncilFoundation } from './councilFoundationPlan.js'
export { parseValue } from './councilManagement.js'
import { account, multi, records } from './councilFinance.js'
import { encode, governanceReader } from './councilGovernance.js'
import {
  officeHeaders as legacyOffice,
  governanceHeaders as legacyGov,
  admissionHeaders,
} from './worldRegistryHeaders.js'
import { workshopHeaders } from './workshopHeaders.js'
import type { Pin, World, Intent, Preview } from './councilTypes.js'

type Tx = SubmittableExtrinsic<'promise'>
const weight = { refTime: 10000000000n, proofSize: 500000 }
function requireThat(value: unknown, reason = 'NOT_AUTHORIZED'): asserts value {
  if (!value) throw Error(reason)
}

async function nativePlan(reg: Registry, pin: Pin, s: World, signer: string, intent: Intent) {
  const { api } = reg
  const f = s.finance
  requireThat(f?.policy, 'POLICY')
  const { action } = intent
  const view = await api.at(s.hash)
  const pure = pin.root.project
  const proxy = api.tx.proxy!
  const finance = f.groups.find((g) => g.proxy === 'Any')!
  const veto = f.groups.find((g) => g.proxy === 'CancelProxy')
  const group = action === 'reject' ? veto : finance
  requireThat(!intent.execute || !['reject', 'withdraw'].includes(action))
  requireThat(group)
  if (!intent.execute) requireThat(group.members.includes(signer))
  const m = finance.delegate
  let tx: Tx
  let effectiveAfter = 0
  let digest: string
  let partial = false
  if (action === 'reject' || action === 'withdraw') {
    const item = f.announcements.find((x) => x.hash === intent.hash && x.delegate === m)
    requireThat(item)
    digest = item.hash
    tx =
      action === 'reject'
        ? proxy.proxy!(pure, 'CancelProxy', proxy.rejectAnnouncement!(m, digest).method)
        : proxy.removeAnnouncement!(pure, digest)
  } else {
    let inner: Tx
    if (action === 'pay') {
      const target = account(intent.target ?? '')
      const value = parseValue(intent.value ?? '')
      requireThat(target !== pure && value <= parseValue(f.spendable), 'AMOUNT')
      inner = api.tx.balances!.transferKeepAlive!(target, value)
    } else {
      requireThat(['rotate', 'vetoGroup', 'removeVeto'].includes(action))
      const role = action === 'rotate' ? 'Any' : 'CancelProxy'
      const delay = role === 'Any' ? 30 : 0
      const existing = role === 'Any' ? finance : veto
      const calls = []
      if (action !== 'removeVeto') {
        const members = (intent.members ?? []).map(account)
        const delegate = multi(members)
        // A roster is public evidence. Require it in the distribution before rotating.
        requireThat(
          pin.groups?.some((list) => multi(list) === delegate),
          'ROSTER',
        )
        const other = role === 'Any' ? veto : finance
        requireThat(
          !members.some((key) => other?.members.includes(key) || key === pure) &&
            !f.groups.some((g) => g.delegate === delegate),
          'OVERLAP',
        )
        const waiting = await records(view, delegate)
        requireThat(!waiting.notices.length && !waiting.approvals.length, 'DIRTY_GROUP')
        calls.push(proxy.addProxy!(delegate, role, delay))
      } else requireThat(existing)
      if (existing) calls.push(proxy.removeProxy!(existing.delegate, role, delay))
      inner = api.tx.utility!.batchAll!(calls)
    }
    digest = inner.method.hash.toHex()
    const item = f.announcements.find((x) => x.hash === digest && x.delegate === m)
    if (action !== 'pay') {
      requireThat(!f.announcements.some((a) => a.hash !== digest || a.delegate !== m), 'PENDING')
      if (intent.execute) requireThat(!f.approvals.length, 'PENDING')
    }
    if (intent.execute) {
      requireThat(item, 'NO_ANNOUNCEMENT')
      effectiveAfter = item.height + finance.delay
      requireThat(s.native >= effectiveAfter, 'EARLY')
      tx = proxy.proxyAnnounced!(m, pure, 'Any', inner.method)
    } else {
      requireThat(!item, 'DUPLICATE')
      tx = proxy.announce!(pure, digest)
    }
  }
  const relay = intent.execute && !['reject', 'withdraw'].includes(action)
  if (!relay) {
    if (group.members.length === 3) {
      requireThat(multi(group.members) === group.delegate)
      const hash = tx.method.hash.toHex()
      const pending = f.approvals.find((a) => a.group === group.delegate && a.hash === hash)
      requireThat(!pending?.signers.includes(signer), 'DUPLICATE')
      const stored = await view.query.multisig!.multisigs!(group.delegate, hash)
      const prior = (stored as unknown as { unwrapOr(v: null): { when: unknown } | null }).unwrapOr(
        null,
      )
      requireThat(!!pending === !!prior, 'PENDING')
      partial = !prior
      const others = sortAddresses(
        group.members.filter((a) => a !== signer),
        137,
      )
      tx = api.tx.multisig!.asMulti!(2, others, prior?.when ?? null, tx.method, weight)
    }
  }
  return {
    tx,
    target: pure,
    digest,
    effectiveAfter,
    partial,
    gas: '0',
    authorization: JSON.stringify({
      group,
      relay,
      groups: f.groups,
      approvals: f.approvals,
      announcements: f.announcements,
      free: f.free,
      reserved: f.reserved,
      spendable: f.spendable,
    }),
  }
}

export async function gearPlan(
  reg: Registry,
  pin: Pin,
  s: World,
  signer: string,
  intent: Intent,
  foundation?: CouncilFoundation,
) {
  if (foundation) {
    const {
      call,
      evidence,
      value = 0n,
      effectiveAfter = 0,
      gas = 65000000000,
    } = await foundationTerms(reg, pin, s, signer, intent, foundation)
    const g = s.governance!
    const tx = reg.api.tx.gear!.sendMessage!(call.program, call.payload, gas, value, true)
    return {
      tx,
      target: call.program,
      digest: tx.method.hash.toHex(),
      effectiveAfter,
      partial: false,
      gas: String(gas),
      attached: amount(value),
      authorization: JSON.stringify({
        offices: g.offices,
        stage: g.stage,
        delivery: g.delivery,
        latest: g.latest,
        latestDigest: g.latestDigest,
        approved: g.approved,
        workshop: g.workshop,
        code: pin.workshopCode,
        manifest: pin.manifest,
        bound: g.bound,
        revoked: g.revoked,
        activated: g.activated,
        stopped: g.stopped,
        evidence,
        reply: call.payload.slice(0, 30) + call.service.toString(16).padStart(2, '0') + '00',
      }),
    }
  }
  const office = legacyOffice
  const gov = legacyGov
  const g = s.governance
  requireThat(g && !g.missing.length && g.stage === 1, 'GOVERNANCE')
  const { action, role, id } = intent
  const [tech, lead] = g.offices
  requireThat(tech && lead)
  const technical = tech.holder === signer,
    world = lead.holder === signer
  let target = pin.root.address
  let payload: string
  let effectiveAfter = 0
  let evidence: unknown
  const build = (header: string, type: string, args: unknown) => header + encode(reg, type, args)
  const reader = governanceReader(reg, pin)
  if (action === 'appoint' || action === 'resign') {
    const current = g.offices.find((x) => x.role === role)
    requireThat(current?.holder === signer && !current.pending)
    const to = account(intent.target ?? '')
    const charter = pin.root.charter
    requireThat(
      ![
        charter.founder,
        ...charter.committee,
        tech.holder,
        lead.holder,
        g.workshop,
        charter.bond[0],
      ].includes(to),
      'SUCCESSOR',
    )
    payload = build(office.Schedule, '(u8,H256,u32,bool)', [
      role,
      to,
      current.epoch,
      action === 'resign',
    ])
  } else if (action === 'finish' || action === 'cancel') {
    const record = await reader.change(s.hash, id ?? 0)
    requireThat(
      record &&
        s.gear < record.until &&
        !record.result &&
        g.offices.some((x) => x.role === record.role && x.pending === id),
    )
    requireThat(
      action === 'cancel' ? record.from === signer : s.gear >= Math.max(record.ready, g.delivery),
    )
    effectiveAfter = record.ready
    evidence = record
    payload = build(office.Finish, '(u8,u64,bool)', [record.role, id, action === 'cancel'])
  } else if (action === 'grant' || action === 'revoke') {
    requireThat((technical || world) && !g.revoked)
    requireThat(action === 'grant' ? s.gear >= g.delivery : g.approved === pin.manifest)
    payload = build(gov.Propose, '(u8,H256,u64)', [action === 'grant' ? 1 : 2, pin.manifest, 0])
  } else if (action === 'relay') {
    requireThat(g.revoked ? !g.stopped : !!g.delivery && s.gear < g.delivery && !g.activated)
    if (!g.bound && !g.revoked) {
      target = g.workshop
      payload = workshopHeaders.Bind
    } else payload = build(admissionHeaders.RelayIssuer, 'u64', 1)
  } else {
    const m = await reader.motion(s.hash, id ?? 0)
    requireThat(
      m && !m.stale && !m.executed && m.until > s.gear && m.manifest === pin.manifest && !g.revoked,
      'STALE',
    )
    evidence = m
    if (action === 'execute') {
      requireThat(m.ready && s.gear >= m.ready, 'EARLY')
      effectiveAfter = m.ready
      payload = build(gov.Execute, 'H256', m.digest)
    } else {
      requireThat(action === 'joint' || action === 'technical' || action === 'approve')
      if (action !== 'approve') requireThat(technical && !m.technical && m.action === 1)
      if (action !== 'technical') requireThat(world && !m.approvals.includes(signer))
      if (action === 'joint')
        requireThat(tech.epoch === 1 && lead.epoch === 1 && signer === pin.root.charter.founder)
      payload = build(gov.Approve, '(H256,u8)', [
        m.digest,
        action === 'joint' ? 3 : action === 'technical' ? 1 : 2,
      ])
    }
  }
  if (action === 'grant' || action === 'relay' || action === 'execute') {
    const view = await reg.api.at(s.hash)
    const program = (await view.query.gearProgram!.programStorage!(g.workshop)).toJSON() as {
      active?: { codeId: string; state: { initialized?: null } }
    } | null
    requireThat(
      program?.active?.codeId === pin.workshopCode && program.active.state.initialized === null,
      'WORKSHOP',
    )
  }
  const gas = 65000000000
  const tx = reg.api.tx.gear!.sendMessage!(target, payload, gas, 0, true)
  return {
    tx,
    target,
    digest: tx.method.hash.toHex(),
    effectiveAfter,
    partial: false,
    gas: String(gas),
    authorization: JSON.stringify({
      offices: g.offices,
      stage: g.stage,
      delivery: g.delivery,
      latest: g.latest,
      approved: g.approved,
      workshop: g.workshop,
      code: pin.workshopCode,
      manifest: pin.manifest,
      bound: g.bound,
      revoked: g.revoked,
      activated: g.activated,
      stopped: g.stopped,
      evidence,
    }),
  }
}

export function plan(reg: Registry, pin: Pin, s: World, signer: string, intent: Intent) {
  return buildPlan(reg, pin, s, signer, intent, gearPlan)
}
export async function buildPlan(
  reg: Registry,
  pin: Pin,
  s: World,
  signer: string,
  intent: Intent,
  contractPlan: typeof gearPlan,
) {
  if (pin.abi === mapAbi) requireThat(s.governance && pin.deployment === mapAbi, 'GOVERNANCE')
  const native = ['pay', 'rotate', 'vetoGroup', 'removeVeto', 'reject', 'withdraw'].includes(
    intent.action,
  )
  const { tx, partial, ...terms } = await (native ? nativePlan : contractPlan)(
    reg,
    pin,
    s,
    signer,
    intent,
  )
  const info = await tx.paymentInfo(signer)
  const preview: Preview = {
    ...terms,
    signer,
    action: intent.action,
    call: tx.method.hash.toHex(),
    params: JSON.stringify(intent),
    intent: structuredClone(intent),
    details: JSON.parse(terms.authorization),
    fee: amount(info.partialFee.toBigInt()),
    validBefore: s.native + 16,
    at: s.hash,
  }
  return { tx, partial, preview, native }
}

export function samePreview(previous: Preview, current: Preview, native: number) {
  return (
    native < previous.validBefore &&
    JSON.stringify(previous) ===
      JSON.stringify({ ...current, at: previous.at, validBefore: previous.validBefore })
  )
}
