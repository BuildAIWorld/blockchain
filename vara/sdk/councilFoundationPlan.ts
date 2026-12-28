import { mapAbi } from './foundationTiles.js'
import { checkedLimits } from './councilLimits.js'
import { recovery, recoveryTerms } from './councilRecovery.js'
import type { Foundation, Snapshot } from './foundation.js'
import type { CouncilClient, Intent, Pin, World } from './councilTypes.js'
import { account } from './councilFinance.js'
import { councilAt } from './foundationRead.js'
import {
  check,
  hash,
  motionVotes,
  scheduledRules,
  stakePlan,
  vaultPlan,
  voting,
} from './councilManagement.js'
import type { Registry } from './registry.js'

export type CouncilFoundation = {
  client: Foundation
  reader: Pick<CouncilClient, 'change' | 'motion'>
}
type Terms = {
  call: ReturnType<Foundation['target']>
  evidence?: unknown
  effectiveAfter?: number
  value?: bigint
  gas?: number
}
const zero = '0x' + '00'.repeat(32)
export async function transitionAt(s: Snapshot) {
  return s.read(7, 'Governance.Transition', 'Option<(H256,H256,u32,u32)>') as Promise<
    [string, string, number, number] | null
  >
}
export async function writerAt(s: Snapshot) {
  return s.read(
    7,
    'Governance.Writer',
    'Option<(H256,u32,Option<(H256,H256,H256,u32)>)>',
  ) as Promise<[string, number, [string, string, string, number] | null] | null>
}
export async function successionAt(s: Snapshot) {
  return s.read(
    9,
    'Succession.State',
    '(H256,bool,Option<(H256,H256,u32,u32)>,Option<(H256,H256)>,Option<(H256,H256,H256,u32)>)',
  ) as Promise<
    [
      string,
      boolean,
      [string, string, number, number] | null,
      unknown,
      [string, string, string, number] | null,
    ]
  >
}
async function programAt(reg: Registry, at: string, address: string, code: string) {
  const view = await reg.api.at(at)
  const program = (await view.query.gearProgram!.programStorage!(address)).toJSON() as {
    active?: { codeId: string; state: { initialized?: null } }
  } | null
  check(program?.active?.codeId === code && program.active.state.initialized === null, 'WORKSHOP')
}

export async function foundationTerms(
  reg: Registry,
  pin: Pin,
  w: World,
  signer: string,
  intent: Intent,
  { client, reader }: CouncilFoundation,
): Promise<Terms> {
  const { action, id } = intent
  const g = w.governance
  check(g && !g.missing.length && [1, 2, 3].includes(g.stage), 'GOVERNANCE')
  const tech = g.offices.find((o) => o.role === 1)
  const lead = g.offices.find((o) => o.role === 2)
  check(tech && (g.stage === 1 ? !!lead : !lead), 'OFFICES')
  const technical = tech.holder === signer
  const { founder, committee } = pin.root.charter
  const world =
    g.stage === 1 ? lead?.holder === signer : g.stage === 2 && committee.includes(signer)
  const s = await client.snapshot(w.hash)
  const { encode } = s
  check(
    s.at === w.hash &&
      s.world === pin.root.origin &&
      client.charter &&
      client.peers.length === 11 &&
      [10, 11].includes(pin.codes.length) &&
      client.peers.every((p, i) => (i < pin.codes.length ? !!p && p !== zero : p === zero)) &&
      pin.abi === mapAbi &&
      pin.deployment === mapAbi,
    'WORLD_BINDING',
  )
  if (recovery(intent)) return recoveryTerms(client, s, w.gear, intent)
  if (action === 'scheduleLimits' || action === 'proposeLimits') {
    const direct = action === 'scheduleLimits'
    check(direct ? g.stage === 1 && world : g.stage === 2 || g.stage === 3)
    const manifest = checkedLimits(w, intent.limits, direct ? 0 : client.timing[0])
    const voter =
      technical || world ? undefined : (await voting(client, s, pin, w, signer, intent)).evidence
    return {
      call: direct
        ? client.target(7, 'Governance.UpdateLimits', manifest.slice(2, 32))
        : client.target(
            7,
            'Governance.Propose',
            encode('(u8,H256,u64)', [4, manifest, voter ? intent.token : 0]),
          ),
      effectiveAfter: intent.limits!.start,
      evidence: { action: 4, manifest, limits: w.limits, voter },
    }
  }
  if (action === 'scheduleRules') {
    check(g.stage === 1 && world)
    const { args, evidence } = await scheduledRules(client, s, w, hash(intent.hash), intent.rules)
    return {
      call: client.target(7, 'Governance.ScheduleWorldRules', args),
      gas: 165000000000,
      effectiveAfter: intent.rules!.start,
      evidence,
    }
  }
  if (
    [
      'deposit',
      'spend',
      'transferFinance',
      'scheduleBurn',
      'cancelBurn',
      'confirmBurn',
      'executeBurn',
    ].includes(action)
  )
    return vaultPlan(client, s, w, signer, intent)
  if (action === 'lockStake' || action === 'withdrawStake')
    return stakePlan(client, s, w, signer, intent)
  if (action === 'enrollVoter' || action === 'voteStage' || action === 'voteMotion') {
    if (action === 'voteMotion') {
      check(Number.isSafeInteger(id) && id! > 0, 'ID')
      const m = await reader.motion(w.hash, id!)
      check(m, 'MOTION')
      if (m.action === 4)
        check(checkedLimits(w, m.limits, m.ready ? 0 : client.timing[0]) === m.manifest, 'MOTION')
      const result = await voting(
        client,
        s,
        pin,
        { ...w, governance: { ...g, motions: [m] } },
        signer,
        intent,
      )
      check(result.call)
      return { call: result.call, evidence: { ...result.evidence, motion: m } }
    }
    const result = await voting(client, s, pin, w, signer, intent)
    check(result.call)
    return { call: result.call, evidence: result.evidence }
  }
  if (action === 'appoint' || action === 'resign' || action === 'transferReview') {
    const role = action === 'transferReview' ? 1 : intent.role
    const current = g.offices.find((o) => o.role === role)
    check(current?.holder === signer && !current.pending)
    const to = account(intent.target ?? '')
    check(
      ![founder, ...committee, tech.holder, lead?.holder, client.project, ...client.peers].includes(
        to,
      ),
      'SUCCESSOR',
    )
    const call =
      action === 'transferReview'
        ? client.target(7, 'Governance.TransferReview', encode('(H256,u32)', [to, current.epoch]))
        : client.target(
            7,
            'Offices.Schedule',
            encode('(u8,H256,u32,bool)', [role, to, current.epoch, action === 'resign']),
          )
    return { call, evidence: { to, current } }
  }
  if (action === 'finish' || action === 'cancel') {
    check(Number.isSafeInteger(id) && id! > 0, 'ID')
    const record = await reader.change(w.hash, id!)
    check(
      record &&
        w.gear < record.until &&
        !record.result &&
        g.offices.some(
          (o) =>
            o.role === record.role &&
            o.pending === id &&
            o.epoch === record.epoch &&
            o.holder === record.from,
        ),
    )
    const ready = Math.max(record.ready, g.delivery)
    check(action === 'cancel' ? record.from === signer : w.gear >= ready)
    return {
      call: client.target(
        7,
        'Offices.Finish',
        encode('(u8,u64,bool)', [record.role, id, action === 'cancel']),
      ),
      effectiveAfter: action === 'cancel' ? 0 : ready,
      evidence: record,
    }
  }
  if (!['execute', 'joint', 'technical', 'approve'].includes(action))
    await programAt(reg, w.hash, g.workshop, pin.workshopCode)
  if (action === 'grant' || action === 'revoke' || action === 'replaceWorkshop') {
    const voter =
      technical || world ? undefined : (await voting(client, s, pin, w, signer, intent)).evidence
    const kind = action === 'grant' ? 1 : action === 'revoke' ? 2 : 3
    if (kind === 3) {
      const writer = await writerAt(s)
      check(
        g.stage === 3 &&
          g.revoked &&
          g.approved === pin.manifest &&
          writer &&
          !writer[2] &&
          !(await transitionAt(s)),
      )
    } else
      check(
        !g.revoked &&
          (kind === 1
            ? w.gear >= g.delivery && (g.approved === zero || g.approved === pin.manifest)
            : g.approved === pin.manifest),
      )
    return {
      call: client.target(
        7,
        'Governance.Propose',
        encode('(u8,H256,u64)', [kind, pin.manifest, voter ? intent.token : 0]),
      ),
      evidence: { voter, action: kind },
    }
  }
  if (action === 'relay') {
    check(g.revoked ? !g.stopped : !!g.delivery && w.gear < g.delivery && !g.activated)
    const authority = await councilAt(s)
    check(authority)
    const { registration } = authority
    const decision = registration[0]
    const deliver =
      decision?.[2] === (g.revoked ? 2 : 1) && decision[3] === g.delivery && !registration[1]
    return {
      call: deliver
        ? client.target(0, 'Admission.Deliver')
        : client.target(7, 'Governance.RelayDecision'),
      evidence: { registration },
      gas: 80000000000,
    }
  }
  if (action === 'relayPlan' || action === 'sealWorkshop' || action === 'relayWorkshop') {
    check(g.stage === 3 && g.revoked && g.stopped)
    const [transition, state, writer, authority] = await Promise.all([
      transitionAt(s),
      successionAt(s),
      writerAt(s),
      councilAt(s),
    ])
    check(transition && transition[0] === hash(intent.hash) && writer && authority, 'TRANSITION')
    const [digest, next, stop, end] = transition
    const evidence = {
      transition,
      state,
      writer,
      registration: authority.registration,
      issuer: authority.issuer,
    }
    if (action === 'relayPlan') {
      check(!writer[2] && !state[4])
      return { call: client.target(7, 'Governance.RelayPlan'), evidence, gas: 90000000000 }
    }
    if (action === 'relayWorkshop') {
      check(state[4]?.[0] === digest || w.gear >= end, 'EARLY')
      return { call: client.target(9, 'Succession.Relay'), evidence, gas: 100000000000 }
    }
    check(
      !writer[2] &&
        !state[4] &&
        JSON.stringify(state[2]) === JSON.stringify(transition) &&
        JSON.stringify(authority.registration[2]) === JSON.stringify(transition) &&
        authority.issuer?.[4] &&
        BigInt(authority.issuer[1]) === 0n &&
        w.gear >= stop &&
        w.gear < end,
      'TRANSITION',
    )
    await programAt(reg, w.hash, next, pin.workshopCode)
    return {
      call: client.target(9, 'Succession.Seal', digest.slice(2)),
      evidence,
      effectiveAfter: stop,
      gas: 140000000000,
    }
  }
  check(
    ['execute', 'joint', 'technical', 'approve'].includes(action) &&
      Number.isSafeInteger(id) &&
      id! > 0,
    'ID',
  )
  const m = await reader.motion(w.hash, id!)
  check(
    m &&
      !m.stale &&
      !m.executed &&
      m.stage === g.stage &&
      m.until > w.gear &&
      (m.action === 4
        ? g.stage >= 2 && checkedLimits(w, m.limits, m.ready ? 0 : client.timing[0]) === m.manifest
        : [1, 2, 3].includes(m.action) &&
          m.manifest === pin.manifest &&
          (m.action === 3 ? g.stage === 3 && g.revoked : !g.revoked)),
    'STALE',
  )
  if (m.action !== 4) await programAt(reg, w.hash, g.workshop, pin.workshopCode)
  if (action === 'execute') {
    check(
      m.ready &&
        w.gear >= m.ready &&
        (m.action === 2 || m.technical) &&
        (g.stage === 3 ? m.votes === 2 : m.approvals.length === g.stage),
      'EARLY',
    )
    if (m.action === 3) {
      const writer = await writerAt(s)
      check(writer && !writer[2] && !(await transitionAt(s)), 'TRANSITION')
    }
    return {
      call: client.target(7, 'Governance.Execute', m.digest.slice(2)),
      evidence: m,
      effectiveAfter: m.limits?.start ?? m.ready,
      gas: 80000000000,
    }
  }
  if (action !== 'approve') {
    check(technical && !m.technical && m.action !== 2)
    if (m.votes) check(!(await motionVotes(s, m.id)).some((row) => row[1] === signer))
  }
  if (action !== 'technical') check(world && !m.approvals.includes(signer))
  if (action === 'joint') check(tech.epoch === 1 && lead?.epoch === 1 && signer === founder)
  const mask = action === 'joint' ? 3 : action === 'technical' ? 1 : 2
  return {
    call: client.target(7, 'Governance.Approve', encode('(H256,u8)', [m.digest, mask])),
    evidence: m,
  }
}
