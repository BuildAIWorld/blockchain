import { mapAbi } from './foundationTiles.js'
import type { World, Pin, Action, CouncilPin } from './councilTypes.js'
import { account } from './councilFinance.js'

function selectedAccount(value: string) {
  if (!value) return ''
  try {
    return account(value)
  } catch {
    return ''
  }
}

// Action discovery is advisory. The signing plan rechecks the selected intent.
export function permissions({ s, pin }: { s: World; pin: CouncilPin }, value: string) {
  const address = selectedAccount(value)
  const g = s.governance,
    f = s.finance
  const tech = g?.offices.find((o) => o.role === 1 && o.holder === address)
  const lead = g?.offices.find((o) => o.role === 2 && o.holder === address)
  const finance =
    f?.policy && f.groups.some((x) => x.proxy === 'Any' && x.members.includes(address))
  const veto =
    f?.policy && f.groups.some((x) => x.proxy === 'CancelProxy' && x.members.includes(address))
  const actions: Action[] = []
  const offices = [tech, lead].filter((o) => !!o)
  const committee = pin.root?.charter?.committee
  const elected = g?.stage === 2 && committee?.includes(address)
  const solo = !committee || committee.some((key) => /^0x0{64}$/.test(key))
  const vault = s.vault?.finance === address
  if (
    g &&
    [1, 2, 3].includes(g.stage) &&
    !g.missing.length &&
    g.motions.every((m) => motionKind(m.action) !== 'unknown')
  ) {
    if (offices.some((o) => !o.pending)) actions.push('appoint', 'resign')
    if (offices.some((o) => o.pending)) actions.push('cancel')
    if (g.offices.some((o) => o.pending)) actions.push('finish')
    const proposer = tech || lead || elected || g.stage === 3
    if (proposer && !g.revoked && s.gear >= g.delivery) actions.push('grant')
    if (proposer && !g.revoked && 'manifest' in pin && g.approved === pin.manifest)
      actions.push('revoke')
    if (
      g.latest &&
      (!g.revoked || g.stage === 3 || g.motions.some((m) => m.action === 4)) &&
      (g.latest > g.motions.length ||
        g.motions.some((m) => !m.executed && !m.stale && s.gear < m.until))
    ) {
      if (tech) actions.push('technical')
      if (lead || elected) actions.push('approve')
      if (tech?.epoch === 1 && lead?.epoch === 1) actions.push('joint')
      if (g.stage === 3) actions.push('voteMotion')
      actions.push('execute')
    }
    if (g.revoked ? !g.stopped : !!g.delivery && s.gear < g.delivery && !g.activated)
      actions.push('relay')
    if (s.capabilities?.management) {
      if (s.limits && !s.limits.next && s.limitNotice) {
        if (lead && g.stage === 1) actions.push('scheduleLimits')
        if (g.stage >= 2 && proposer) actions.push('proposeLimits')
      }
      if (tech && !tech.pending) actions.push('transferReview')
      if (lead && g.stage === 1 && s.capabilities?.scheduleRules && !s.rules.next)
        actions.push('scheduleRules')
      if (s.vault) {
        actions.push('deposit')
        if (vault) actions.push('spend', 'transferFinance', 'confirmBurn')
        if (lead && g.stage === 1) actions.push('scheduleBurn', 'cancelBurn')
        actions.push('executeBurn')
      }
      actions.push('lockStake', 'withdrawStake', 'enrollVoter')
      actions.push('retryPayment', 'deliverStock', 'recoverBirth', 'resumePurchase', 'closeAction')
      if (g.stage < 3 && !solo && s.gear >= g.delivery) actions.push('voteStage')
      if (g.stage === 3 && g.revoked) {
        actions.push('replaceWorkshop')
        if (g.stopped) actions.push('relayPlan', 'sealWorkshop', 'relayWorkshop')
      }
    }
  }
  if (f?.policy) {
    if (finance || f.announcements.length) {
      actions.push('pay')
      if ('groups' in pin && pin.groups?.length) actions.push('rotate', 'vetoGroup')
      if (f.groups.some((group) => group.proxy === 'CancelProxy')) actions.push('removeVeto')
    }
    if (finance && f.announcements.length) actions.push('withdraw')
    if (veto && f.announcements.length) actions.push('reject')
  }
  const review =
    g?.motions.filter(
      (m) =>
        !m.stale &&
        !m.executed &&
        m.until > s.gear &&
        motionKind(m.action) !== 'unknown' &&
        ((tech && !m.technical && m.action !== 2) ||
          ((lead || elected) && !m.approvals.includes(address)) ||
          !!m.ready),
    ) ?? []
  const changes =
    g?.changes.filter((c) => !c.result && (c.from === address || c.ready <= s.gear)) ?? []
  const financialPending =
    finance || veto
      ? (f?.announcements.length ?? 0) +
        (f?.approvals.filter(
          (a) =>
            !a.signers.includes(address) &&
            f.groups.some((g) => g.delegate === a.group && g.members.includes(address)),
        ).length ?? 0)
      : 0
  return {
    financialPending,
    changes,
    tech,
    lead,
    finance,
    veto,
    offices,
    actions: address && pin.root?.charter && s.capabilities?.management ? actions : [],
    vault,
    solo,
    elected,
    review,
    showSolo: !!g && g.stage < 3 && solo,
    voterSubmission: g?.stage === 3 && !tech,
    reason: !address
      ? 'NO_ACCOUNT'
      : (s.capabilities?.reason ?? (!actions.length ? 'NOT_AUTHORIZED' : undefined)),
  }
}

const names = [
  'world-registry',
  'environment',
  'catalog',
  'resident',
  'world',
  'land',
  'message',
  'governance',
  'voting-bond',
  'workshop',
  'treasury',
] as const
const sections = [0, 4, 4, 4, 4, 4, 5, 2, 2, 2, 3] as const
export function programs(pin: Pick<Pin, 'codes'>) {
  return pin.codes.map((code, role) => ({
    code,
    role,
    id: names[role] ?? 'unknown',
    section: sections[role] ?? 0,
    label:
      [
        'Registry',
        'Environment',
        'Catalog',
        'Resident',
        'World',
        'Land',
        'Message',
        'Governance',
        'Voting bond',
        'Workshop',
        'Treasury',
      ][role] ?? 'Unknown',
  }))
}
export function ledgerRole(id: string | null) {
  if (!id) return
  return ([3, 4, 5] as const).find((role) => names[role] === id || String(role) === id)
}
export function motionKind(value: number) {
  return value === 1
    ? 'grant'
    : value === 2
      ? 'revoke'
      : value === 3
        ? 'succession'
        : value === 4
          ? 'limits'
          : 'unknown'
}
export function groupThreshold(group: { members: string[]; threshold?: number }) {
  const n =
    group.threshold ?? (group.members.length === 3 ? 2 : group.members.length === 1 ? 1 : undefined)
  return n ? n + '/' + group.members.length : undefined
}
export function officeName(role: number) {
  return role === 1 ? 'technical' : role === 2 ? 'leader' : 'unknown'
}

export function votingTerms(s: World, pin: CouncilPin) {
  const g = s.governance
  const vote = g?.voting
  if (!g || !vote) return
  const committee = pin.root.charter?.committee
  return {
    start: vote.term * vote.round,
    end: vote.term * (vote.round + 1) - 1,
    threshold: g.stage < 3 && committee?.every((a) => !/^0x0+$/.test(a)) ? 2 : undefined,
  }
}
export function ledgerOptions() {
  return ([3, 4, 5] as const).map((role) => ({
    role,
    id: names[role],
    label: ['Resident', 'World', 'Land'][role - 3]!,
  }))
}
export function supportsManagement(pin: CouncilPin) {
  return !!pin.root.charter && pin.abi === mapAbi && pin.deployment === mapAbi
}
