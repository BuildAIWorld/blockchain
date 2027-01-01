import { validSurvey } from './foundationWire.js'
import { u8aToHex } from '@polkadot/util'
import { account } from './councilFinance.js'
import type { Intent, Pin, PreparedRuleSchedule, RuleSchedule, World } from './councilTypes.js'
import type { Snapshot, Foundation } from './foundation.js'
import { motionAt } from './foundationRead.js'
import { amount, unit } from './registry.js'

const zero = '0x' + '00'.repeat(32)
const maxBlock = 0xffffffff
export function check(value: unknown, reason = 'NOT_AUTHORIZED'): asserts value {
  if (!value) throw Error(reason)
}
export function parseValue(text: string, allowZero = false) {
  check(typeof text === 'string' && /^(0|[1-9]\d{0,26})(\.\d{1,12})?$/.test(text), 'AMOUNT')
  const [whole, fraction = ''] = text.split('.')
  const value = BigInt(whole!) * unit + BigInt(fraction.padEnd(12, '0'))
  check((allowZero || value > 0n) && value < 2n ** 128n, 'AMOUNT')
  return value
}
export function hash(value?: string) {
  check(typeof value === 'string' && /^0x[0-9a-f]{64}$/.test(value) && value !== zero, 'HASH')
  return value
}
function u32(value: number | undefined, min = 0): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= maxBlock
}
function u64(value?: string) {
  check(
    typeof value === 'string' && /^[1-9]\d{0,19}$/.test(value) && BigInt(value) < 2n ** 64n,
    'U64',
  )
  return BigInt(value)
}
function tuple(values: unknown, length = 5) {
  return (
    Array.isArray(values) &&
    values.length === length &&
    Object.keys(values).length === length &&
    Array.from(values).every((_, i) => Object.hasOwn(values, i))
  )
}

function ruleStartBounds(world: World, notice: number, transferTtl: number) {
  const { gear, deadline } = world
  check(u32(gear) && u32(deadline) && u32(notice, 1), 'WORLD_RULES')
  check(u32(transferTtl, 1), 'WINDOW')
  const earliest = Math.max(gear + notice, deadline)
  const latest = maxBlock - transferTtl
  check(earliest <= latest, 'START')
  return { earliest, latest }
}

function checkRuleTerms(burns?: number[], windows?: number[]) {
  check(burns && windows && tuple(burns) && tuple(windows, 7), 'RULES')
  check(burns.every((n) => u32(n) && n <= 10000), 'BPS')
  check(windows.every((n) => u32(n, 1)) && validSurvey([windows[1], windows[5], windows[6]]), 'WINDOW')
}

/** Prepare a draft locally. Only the ledgers can enforce uniqueness at execution. */
export function prepareRuleSchedule(
  world: World,
  transferTtl: number,
  previous?: PreparedRuleSchedule,
): PreparedRuleSchedule {
  check(world.capabilities?.management && world.governance?.stage === 1, 'NOT_AUTHORIZED')
  check(world.governance.missing?.length === 0, 'GOVERNANCE')
  const { version: parent, notice, next, windows, burns } = world.rules
  check(u32(parent, 1) && parent < maxBlock && next === null, 'PARENT')
  check(world.capabilities.scheduleRules && notice !== undefined, 'WORLD_RULES')
  checkRuleTerms(burns, windows)
  const { earliest, latest } = ruleStartBounds(world, notice, transferTtl)
  const recommended = earliest + 120
  let id: string
  if (previous === undefined) {
    check(typeof globalThis.crypto?.getRandomValues === 'function', 'RANDOM_UNAVAILABLE')
    const bytes = globalThis.crypto.getRandomValues(new Uint8Array(32))
    id = hash(u8aToHex(bytes))
  } else {
    check(previous?.parent === parent, 'PARENT')
    id = hash(previous.hash)
  }
  return Object.freeze({
    parent,
    hash: id,
    gear: world.gear,
    deadline: world.deadline,
    notice,
    earliest,
    latest,
    recommended: recommended <= latest ? recommended : null,
  })
}

export async function scheduledRules(
  client: Foundation,
  s: Snapshot,
  world: World,
  id: string,
  rules?: RuleSchedule,
) {
  check(rules && tuple(rules.prices), 'RULES')
  const { parent, start, burns, windows } = rules
  checkRuleTerms(burns, windows)
  const prices = rules.prices.map((text) => parseValue(text, true))
  check(prices.every((n) => n <= 1000000n * unit) && prices[4]! % 10n === 0n, 'PRICE')
  const schedule = client.timing
  const [version, window, observation, grace, pending] = (await s.read(
    4,
    'Rounds.RoundTerms',
    '(u32,u32,u32,u32,Option<u32>)',
  )) as [number, number, number, number, number | null]
  check(
    u32(parent, 1) &&
      parent < maxBlock &&
      parent === version &&
      world.rules.windows?.[1] === window &&
      world.rules.windows[5] === observation && world.rules.windows[6] === grace &&
      !pending &&
      world.rules.version === parent &&
      !world.rules.next,
    'PARENT',
  )
  const { earliest, latest } = ruleStartBounds(world, schedule[6], windows[2])
  check(u32(start, 1) && start >= earliest && start <= latest, 'START')
  const current = world.rules
  check(world.capabilities?.scheduleRules && current.burns && current.windows, 'WORLD_RULES')
  const existing = [current.explore, current.buy, current.birth, current.transfer, current.travel]
  check(
    prices.some((n, i) => n !== parseValue(existing[i]!, true)) ||
      burns.join() !== current.burns.join() ||
      windows.join() !== current.windows.join(),
    'UNCHANGED',
  )
  return {
    args: s.encode(
      '(H256,u32,u32,(u128,u128,u128,u128,u128),(u16,u16,u16,u16,u16),(u32,u32,u32,u32,u32,u32,u32))',
      [id, parent, start, prices, burns, windows],
    ),
    evidence: { rules: world.rules, window, notice: schedule[6] },
  }
}

type Id = string | number
type Voter = [string, Id, number, number]
type Ballot = [Id, string, Id, number][]
export async function stakeAt(s: Snapshot, signer: string) {
  return s.read(8, 'Stake.Position', 'Option<(u32,u32)>', signer.slice(2)) as Promise<
    [number, number] | null
  >
}
export async function voterAt(s: Snapshot, token: string) {
  return s.read(
    7,
    'Governance.Voter',
    'Option<(H256,u64,u32,u32)>',
    s.encode('u64', token),
  ) as Promise<Voter | null>
}
export async function votesAt(s: Snapshot, stage: number, round: number) {
  return s.read(
    7,
    'Governance.Ballots',
    'Vec<(u64,H256,u64,u32)>',
    s.encode('(u8,u32)', [stage, round]),
  ) as Promise<Ballot>
}
export async function motionVotes(s: Snapshot, id: number) {
  const record = await motionAt(s, id)
  check(record, 'MOTION')
  return (record.motion as { 8: Ballot })[8]
}
export async function voting(
  client: Foundation,
  s: Snapshot,
  pin: Pin,
  world: World,
  signer: string,
  intent: Intent,
) {
  const { action } = intent
  const { stage, delivery, offices } = world.governance!
  const token = u64(intent.token)
  const schedule = client.timing
  const [controller, voter] = await Promise.all([
    s.read(3, 'Residents.Controller', 'Option<(H256,u64)>', s.encode('u64', token)) as Promise<
      [string, Id] | null
    >,
    voterAt(s, intent.token!),
  ])
  check(controller?.[0] === signer, 'CONTROLLER')
  const version = BigInt(controller[1])
  check(
    typeof intent.version === 'string' &&
      /^(0|[1-9]\d{0,19})$/.test(intent.version) &&
      BigInt(intent.version) === version,
    'VERSION',
  )
  const evidence = { controller, voter, notice: schedule[0], term: schedule[3] }
  if (action === 'enrollVoter') {
    const position = await stakeAt(s, signer)
    check(position && position[1] > world.gear, 'STAKE')
    check(
      !voter ||
        (BigInt(voter[1]) <= version &&
          (voter[0] !== signer || BigInt(voter[1]) !== version || voter[3] < position[1])),
      'DUPLICATE',
    )
    return {
      call: client.target(7, 'Governance.EnrollVoter', s.encode('(u64,u64)', [token, version])),
      evidence: { ...evidence, position },
    }
  }
  check(
    voter &&
      voter[0] === signer &&
      BigInt(voter[1]) === version &&
      voter[2] + schedule[0] <= world.gear &&
      world.gear < voter[3],
    'VOTER',
  )
  if (action !== 'voteStage' && action !== 'voteMotion') {
    check(stage === 3)
    return { evidence }
  }
  let round = 0,
    digest = zero
  let votes: Ballot
  if (action === 'voteStage') {
    round = Math.floor(world.gear / schedule[3])
    check(stage < 3 && pin.root.charter.committee.every((a) => a !== zero), 'COMMITTEE')
    check(world.gear >= delivery && Math.floor(voter[3] / schedule[3]) > round, 'TERM')
    votes = await votesAt(s, stage, round)
  } else {
    const m = world.governance!.motions.find((m) => m.id === intent.id)
    check(
      m &&
        stage === 3 &&
        m.stage === stage &&
        (m.action === 4 ? !!m.limits : m.manifest === pin.manifest) &&
        !m.stale &&
        !m.executed &&
        world.gear < m.until &&
        voter[3] >= m.until &&
        (m.action === 2 || offices[0]?.holder !== signer),
      'MOTION',
    )
    digest = m.digest
    votes = await motionVotes(s, m.id)
  }
  check(
    votes.length < 2 && !votes.some(([id, who]) => BigInt(id) === token || who === signer),
    'DUPLICATE',
  )
  const args = s.encode('(u8,u32,H256,u64,u64)', [stage, round, digest, token, version])
  return {
    call: client.target(7, 'Governance.Vote', args),
    evidence: { ...evidence, round, digest, votes },
  }
}

export async function burnAt(s: Snapshot, proposal: string) {
  return s.read(
    10,
    'Vault.BurnOrder',
    'Option<(u128,u32,u32,u32,u8)>',
    proposal.slice(2),
  ) as Promise<[Id, number, number, number, number] | null>
}
export async function vaultPlan(
  client: Foundation,
  s: Snapshot,
  world: World,
  signer: string,
  intent: Intent,
) {
  const { action } = intent
  const { vault, governance: g } = world
  check(vault && client.peers[10] && client.peers[10] !== zero, 'VAULT')
  const finance = vault.finance === signer
  const leader = g?.stage === 1 && g.offices.some((o) => o.role === 2 && o.holder === signer)
  if (action === 'deposit') {
    const value = parseValue(intent.value ?? '')
    check(!vault.received || parseValue(vault.received, true) + value < 2n ** 128n, 'AMOUNT')
    return { call: client.target(10, 'Vault.Deposit'), value, evidence: { vault } }
  }
  if (action === 'spend' || action === 'transferFinance') {
    check(finance)
    const to = account(intent.target ?? '')
    check(!client.peers.includes(to), 'ACCOUNT')
    if (action === 'transferFinance') {
      check(to !== signer && to !== client.project, 'SUCCESSOR')
      return {
        call: client.target(10, 'Vault.TransferFinance', to.slice(2)),
        evidence: { vault, to },
      }
    }
    const value = parseValue(intent.value ?? '')
    check(value <= parseValue(vault.available, true), 'AMOUNT')
    return {
      call: client.target(10, 'Vault.Spend', s.encode('(H256,u128)', [to, value])),
      evidence: { vault, to },
    }
  }
  const proposal = hash(intent.hash)
  const order = await burnAt(s, proposal)
  const evidence = { vault, order, proposal, burnValue: order && amount(BigInt(order[0])) }
  if (action === 'scheduleBurn') {
    check(leader)
    check(!order, 'DUPLICATE')
    const value = parseValue(intent.value ?? '')
    check(value <= parseValue(vault.available, true), 'AMOUNT')
    check(u32(intent.delay) && world.gear + intent.delay <= maxBlock, 'DELAY')
    const args = s.encode('(H256,u128,u32)', [proposal, value, intent.delay])
    return { call: client.target(7, 'Governance.ScheduleTreasuryBurn', args), evidence }
  }
  check(order?.[4] === 1, 'BURN_ORDER')
  if (action === 'cancelBurn') {
    check(leader && world.gear < order[2])
    return { call: client.target(7, 'Governance.CancelTreasuryBurn', proposal.slice(2)), evidence }
  }
  if (action === 'confirmBurn') {
    check(finance)
    return { call: client.target(10, 'Vault.ConfirmBurn', proposal.slice(2)), evidence }
  }
  check(action === 'executeBurn' && world.gear >= order[2], 'EARLY')
  return {
    call: client.target(10, 'Vault.ExecuteBurn', proposal.slice(2)),
    effectiveAfter: order[2],
    evidence,
  }
}
export async function stakePlan(
  client: Foundation,
  s: Snapshot,
  world: World,
  signer: string,
  intent: Intent,
) {
  check(intent.value === undefined && intent.target === undefined, 'STAKE_TERMS')
  const [position, [hold, bond]] = await Promise.all([
    stakeAt(s, signer),
    s.read(8, 'Stake.Terms', '(u32,u128)') as Promise<[number, Id]>,
  ])
  check(hold === client.timing[4] && BigInt(bond) === BigInt(client.timing[5]), 'STAKE_TERMS')
  const evidence = { position, hold, bond: amount(BigInt(bond)) }
  if (intent.action === 'lockStake') {
    check(!position && world.gear + hold <= maxBlock, 'STAKE')
    return { call: client.target(8, 'Stake.Lock'), value: BigInt(bond), evidence }
  }
  check(intent.action === 'withdrawStake' && position && world.gear >= position[1], 'EARLY')
  return { call: client.target(8, 'Stake.Withdraw'), effectiveAfter: position[1], evidence }
}
