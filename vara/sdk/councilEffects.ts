import { ruleByVersion } from './foundationRules.js'
import { recovery, recoveryEffect } from './councilRecovery.js'
import type { Intent, Preview, Receipt, World } from './councilTypes.js'
import type { Foundation } from './foundation.js'
import type { Registry } from './registry.js'
import { account } from './councilFinance.js'
import { burnAt, motionVotes, parseValue, stakeAt, voterAt, votesAt } from './councilManagement.js'
import { successionAt, transitionAt, writerAt } from './councilFoundationPlan.js'

type Reply = {
  source: string
  destination: string
  payload: string
  details?: { to: string; code: { success?: string; error?: unknown } }
}
export function programReply(reply: Reply, message: string, p: Preview) {
  if (reply.source !== p.target || reply.destination !== p.signer || reply.details?.to !== message)
    return
  if (reply.details.code.error !== undefined) return { program: 'rejected' as const }
  const header = JSON.parse(p.authorization).reply
  if (reply.details.code.success !== 'Manual' || !header || !reply.payload.startsWith(header))
    return
  const body = reply.payload.slice(header.length)
  if (body === '00') return { program: 'rejected' as const }
  if (['grant', 'revoke', 'replaceWorkshop', 'proposeLimits'].includes(p.action)) {
    if (/^01[0-9a-f]{64}$/.test(body))
      return { program: 'accepted' as const, digest: '0x' + body.slice(2) }
  } else if (p.action === 'appoint' || p.action === 'resign') {
    if (/^01[0-9a-f]{16}$/.test(body)) {
      const id = Number(BigInt('0x' + body.slice(2).match(/../g)!.reverse().join('')))
      if (Number.isSafeInteger(id) && id > 0) return { program: 'accepted' as const, id }
    }
  } else if (body === '01') return { program: 'accepted' as const }
}

export async function findReply(reg: Registry, result: Receipt, p: Preview, head: number) {
  if (!result.message) return
  const { api } = reg
  const start = (await api.rpc.chain.getHeader(result.block)).number.toNumber()
  // Reply events are emitted by the queue processor, not by the signing extrinsic.
  for (let n = start; n <= Math.min(head, start + 8); n++) {
    const hash = n === start ? result.block : await api.rpc.chain.getBlockHash(n)
    const history = await api.query.system!.events!.at(hash)
    for (const { event } of history as unknown as {
      event: { section: string; method: string; data: { toJSON(): unknown }[] }
    }[]) {
      if (event.section !== 'gear' || event.method !== 'UserMessageSent') continue
      const proof = programReply(event.data[0]!.toJSON() as Reply, result.message, p)
      if (proof) return proof
    }
  }
}

export async function managementEffect(
  client: Foundation,
  before: World,
  after: World,
  p: Preview,
  intent: Intent,
) {
  const { action } = intent
  const { signer } = p
  const s = await client.snapshot(after.hash)
  if (recovery(intent)) return recoveryEffect(s, intent)
  const evidence = JSON.parse(p.authorization).evidence
  switch (action) {
    case 'deposit':
    case 'spend': {
      const key = action === 'deposit' ? 'deposited' : 'withdrawn'
      const prior = before.vault?.[key],
        current = after.vault?.[key]
      return (
        !!prior &&
        !!current &&
        parseValue(current, true) === parseValue(prior, true) + parseValue(intent.value!)
      )
    }
    case 'transferFinance':
      return after.vault?.finance === account(intent.target!)
    case 'scheduleBurn':
    case 'cancelBurn':
    case 'confirmBurn':
    case 'executeBurn': {
      const row = await burnAt(s, intent.hash!)
      if (!row) return false
      if (action === 'scheduleBurn')
        return (
          BigInt(row[0]) === parseValue(intent.value!) &&
          row[1] >= before.gear &&
          row[2] - row[1] === intent.delay
        )
      return (
        row[4] === (action === 'confirmBurn' ? 2 : action === 'executeBurn' ? 3 : 4) &&
        row[3] >= before.gear
      )
    }
    case 'lockStake':
    case 'withdrawStake': {
      const position = await stakeAt(s, signer)
      return action === 'withdrawStake'
        ? position === null
        : !!position && position[0] >= before.gear && position[1] - position[0] === evidence.hold
    }
    case 'enrollVoter': {
      const v = await voterAt(s, intent.token!)
      return (
        v?.[0] === signer &&
        BigInt(v[1]) === BigInt(intent.version!) &&
        v[2] >= before.gear &&
        v[3] === evidence.position[1]
      )
    }
    case 'voteStage':
    case 'voteMotion': {
      const votes =
        action === 'voteStage'
          ? await votesAt(s, before.governance!.stage, evidence.round)
          : await motionVotes(s, intent.id!)
      return votes.some(
        ([id, who, v, block]) =>
          BigInt(id) === BigInt(intent.token!) &&
          who === signer &&
          BigInt(v) === BigInt(intent.version!) &&
          block >= before.gear,
      )
    }
    case 'relayPlan':
      return (await successionAt(s))[2]?.[0] === intent.hash
    case 'sealWorkshop':
    case 'relayWorkshop':
      return (
        (await writerAt(s))?.[2]?.[0] === intent.hash ||
        (action === 'relayWorkshop' && !(await transitionAt(s)) && !evidence.state[4])
      )
    case 'scheduleRules': {
      const requested = intent.rules!
      const rows = await Promise.all(
        ([3, 4, 5] as const).map((role) => ruleByVersion(s, role, requested.parent + 1)),
      )
      const row = rows[0]
      return (
        !!row &&
        rows.every((r) => r?.key === row.key) &&
        row.proposal === intent.hash &&
        row.start === requested.start &&
        row.amounts.every((n, i) => n === parseValue(requested.prices[i]!, true)) &&
        row.burns.join() === requested.burns.join() &&
        row.windows.join() === requested.windows.join() &&
        after.rules.version === row.version &&
        after.rules.digest === row.digest
      )
    }
    default:
      return undefined
  }
}
