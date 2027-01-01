import type { LimitStatus, LimitSchedule, LimitVersion } from './foundationLimits.js'
export type { Limits, LimitStatus, LimitSchedule, LimitVersion } from './foundationLimits.js'
import type { Explorer } from './councilExplorerTypes.js'

// Managed deployments include charter and native control evidence.
export type Pin = {
  network: string
  block: string
  abi: number
  deployment: number
  survey: [number, number, number]
  centers: [number, number][]
  partitionCode: string
  root: {
    address: string
    code: string
    origin: string
    project: string
    charter: { founder: string; committee: [string, string]; bond: [string, string] }
  }
  codes: string[]
  birth: string
  control: { pure: string; creator: string; block: number; index: number }
  manifest: string
  workshopCode: string
  groups?: string[][]
}
export type ReadOnlyPin = Pick<
  Pin,
  'network' | 'block' | 'abi' | 'deployment' | 'survey' | 'centers' | 'partitionCode' | 'codes' | 'birth'
> & {
  root: Omit<Pin['root'], 'charter'> & { charter?: never }
}
export type CouncilPin = Pin | ReadOnlyPin
export type Point = { x: number; z: number }
export type Office = {
  role: number
  holder: string
  epoch: number
  pending: number | null
  latest: number
}
export type Change = {
  id: number
  role: number
  from: string
  to: string
  epoch: number
  resign: boolean
  ready: number
  until: number
  result: number
  at: number
}
export type Motion = {
  id: number
  digest: string
  body: string
  action: number
  limits?: LimitSchedule
  manifest: string
  code: string
  shop: string
  opened: number
  techEpoch: number
  g1Epoch: number
  stage: number
  until: number
  ready: number
  technical: string | null
  approvals: string[]
  votes: number
  executed: number
  stale: boolean
}
export type Group = {
  threshold?: number
  delegate: string
  members: string[]
  delay: number
  proxy: string
}
export type Finance = {
  free: string
  reserved: string
  spendable: string
  frozen: string
  groups: Group[]
  policy: boolean
  announcements: { ready?: number; delegate: string; hash: string; height: number }[]
  approvals: { group: string; hash: string; signers: string[] }[]
}
export type World = {
  limits?: LimitStatus
  limitNotice?: number
  capabilities?: { management: boolean; scheduleRules: boolean; reason?: string }
  hash: string
  native: number
  gear: number
  round: number
  deadline: number
  count: number
  capacity: number
  cap: number
  initial: number
  population: number
  origins: (Point & { residents: number })[]
  rules: {
    version: number
    /** Minimum Gear notice for fee and timing changes, independent of limitNotice. */
    notice?: number
    birth: string
    buy: string
    explore: string
    transfer: string
    travel?: string
    window?: number
    next?: number | null
    digest?: string
    burns?: Five<number>
    windows?: [...Five<number>, number, number]
    actualSpeech?: [number, number]
  }
  vault?: { finance: string; available: string; [key: string]: string }
  funds: Record<
    'received' | 'pending' | 'due' | 'projectSent' | 'refundSent' | 'locked' | 'verifiedBurn',
    string
  > | null
  finance: Finance | null
  governance: {
    voting?: {
      term: number
      round: number
      notice: number
      hold: number
      bond: string
      votes: { token: string; wallet: string; version: string; at: number }[]
      nominee: [string, number] | null
    }
    stage: number
    delivery: number
    approved: string
    offices: Office[]
    latest: number
    latestDigest: string
    latestChange: number
    workshop: string
    bound: boolean
    revoked: boolean
    activated: number
    stopped: number
    motions: Motion[]
    changes: Change[]
    missing: number[]
  } | null
}
export type Land = {
  center: Point
  cells: Point[]
  revealed: boolean
  plot: number
  round: {
    deadline: number
    closed: number
    version: number
    draw: string | null
    entrants: { resident: number; wallet: string; nonce: string }[]
  } | null
}
export type Transfer = {
  extrinsic: number | null
  block: number
  index: number
  from: string
  to: string
  value: string
}
export type Order = {
  ledger?: number
  version?: number
  source: string
  action: number
  state: number
  round: number
  opened: number
  attached: string
  locked: string
  paid: string
  refund: string
  payments: {
    purpose: number
    recipient: string
    value: string
    message: string | null
    sentAt: number | null
    credit: { block: number; hash: string; index: number } | null
  }[]
}
export type Five<T> = [T, T, T, T, T]
export type PreparedRuleSchedule = Readonly<{
  parent: number
  hash: string
  gear: number
  deadline: number
  notice: number
  earliest: number
  latest: number
  /** Null when a valid range exists but cannot accommodate the signing margin. */
  recommended: number | null
}>
export type RuleSchedule = {
  parent: number
  start: number
  prices: Five<string>
  burns: Five<number>
  windows: [...Five<number>, number, number]
}
export type RuleVersion = Omit<RuleSchedule, 'parent'> & {
  version: number
  proposal: string
  digest: string
}
export type RuleLedger = {
  name: 'resident' | 'world' | 'land'
  current: RuleVersion | null
  next: number | null
  target: RuleVersion | null
  previous: RuleVersion | null
}
export type RuleComparison = {
  at: string
  gear: number
  version: number
  state: 'waiting' | 'checking' | 'active' | 'historical' | 'missing' | 'conflict'
  ledgers: RuleLedger[]
  target: RuleVersion | null
  previous: RuleVersion | null
  changes: {
    group: 'prices' | 'burns' | 'windows'
    index: number
    before: string | number
    after: string | number
  }[] | null
  actualSpeech: [number, number] | null
}

export type ManagementAction =
  | 'retryPayment'
  | 'deliverStock'
  | 'recoverBirth'
  | 'resumePurchase'
  | 'closeAction'
  | 'scheduleRules'
  | 'scheduleLimits'
  | 'proposeLimits'
  | 'deposit'
  | 'spend'
  | 'transferFinance'
  | 'scheduleBurn'
  | 'cancelBurn'
  | 'confirmBurn'
  | 'executeBurn'
  | 'lockStake'
  | 'withdrawStake'
  | 'enrollVoter'
  | 'voteStage'
  | 'voteMotion'
  | 'transferReview'
  | 'replaceWorkshop'
  | 'relayPlan'
  | 'sealWorkshop'
  | 'relayWorkshop'
export type Action =
  | ManagementAction
  | 'appoint'
  | 'resign'
  | 'cancel'
  | 'finish'
  | 'grant'
  | 'revoke'
  | 'technical'
  | 'approve'
  | 'joint'
  | 'execute'
  | 'relay'
  | 'pay'
  | 'rotate'
  | 'vetoGroup'
  | 'removeVeto'
  | 'reject'
  | 'withdraw'
export type Intent = {
  action: Action
  ledger?: number
  index?: number
  nonce?: string
  payer?: string
  point?: Point
  token?: string
  version?: string
  rules?: RuleSchedule
  limits?: LimitSchedule
  delay?: number
  target?: string
  role?: number
  id?: number
  value?: string
  members?: string[]
  execute?: boolean
  hash?: string
}
export type Preview = {
  signer: string
  action: Action
  target: string
  call: string
  digest: string
  params: string
  fee: string
  gas: string
  attached?: string
  validBefore: number
  at: string
  effectiveAfter: number
  authorization: string
  intent?: Intent
  details?: {
    group?: Group
    workshop?: string
    spendable?: string
    evidence?: {
      to?: string
      action?: number
      round?: number
      digest?: string
      recipient?: string
      amount?: string
      hold?: number
      bond?: string
      vault?: World['vault']
      order?: number[]
      burnValue?: string
      rules?: World['rules']
      limits?: LimitStatus
    }
  }
}
export type Receipt = {
  block: string
  tx: string
  message?: string
  program?: 'accepted' | 'rejected' | 'unknown'
  state: 'confirmed' | 'pending' | 'partial' | 'failed'
  id?: number
}
export type Login = { address: string; expires: number }
export interface CouncilClient extends Partial<Explorer> {
  close(): void
  snapshot(at?: string): Promise<World>
  observation?(
    at: string,
    point: Point,
  ): Promise<{
    time: number
    day: boolean
    temperature: number
    cloud: number
    code: number
  } | null>
  burnOrder?(
    at: string,
    proposal: string,
  ): Promise<{
    amount: string
    created: number
    execute: number
    closed: number
    status: number
  } | null>
  ruleComparison?(at: string, version: number): Promise<RuleComparison>
  limitVersion?(at: string, id: number): Promise<LimitVersion | null>
  motion(at: string, id: number): Promise<Motion | null>
  change(at: string, id: number): Promise<Change | null>
  land(at: string, point: Point, round: number): Promise<Land>
  transfers(
    at: string,
    end: number,
  ): Promise<{ from: number; end: number; rows: Transfer[]; gaps: number[] }>
  order(at: string, payer: string, nonce: string, ledger?: 3 | 4 | 5): Promise<Order | null>
  inclusion(
    at: string,
    block: string,
    tx: string,
  ): Promise<{
    height: number
    index: number
    signer: string
    call: string
    events: string[]
  }>
  extensions(): string[]
  connect(provider: string, onChange: (accounts: string[]) => void): Promise<void>
  selectAccount(address: string): Promise<string>
  login(address: string): Promise<Login>
  logout(): void
  preview(intent: Intent): Promise<Preview>
  submit(preview: Preview, queued: (hash: string) => void): Promise<Receipt>
}
export interface CouncilSDK {
  open(pin: CouncilPin): Promise<CouncilClient>
}
