// Public browser contract. Keep Council's independent type-only copy identical.
export type Pin = {
  network: string
  block: string
  abi: number
  deployment: number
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
export type Group = { delegate: string; members: string[]; delay: number; proxy: string }
export type Finance = {
  free: string
  reserved: string
  spendable: string
  frozen: string
  groups: Group[]
  policy: boolean
  announcements: { delegate: string; hash: string; height: number }[]
  approvals: { group: string; hash: string; signers: string[] }[]
}
export type World = {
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
  rules: { version: number; birth: string; buy: string; explore: string; transfer: string }
  funds: Record<
    'received' | 'pending' | 'due' | 'projectSent' | 'refundSent' | 'locked' | 'verifiedBurn',
    string
  > | null
  finance: Finance | null
  governance: {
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
export type Action =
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
  validBefore: number
  at: string
  effectiveAfter: number
  authorization: string
}
export type Receipt = {
  block: string
  tx: string
  message?: string
  state: 'confirmed' | 'pending' | 'partial' | 'failed'
  id?: number
}
export type Login = { address: string; expires: number }
export interface CouncilClient {
  close(): void
  snapshot(at?: string): Promise<World>
  motion(at: string, id: number): Promise<Motion | null>
  change(at: string, id: number): Promise<Change | null>
  land(at: string, point: Point, round: number): Promise<Land>
  transfers(
    at: string,
    end: number,
  ): Promise<{ from: number; end: number; rows: Transfer[]; gaps: number[] }>
  order(at: string, payer: string, nonce: string): Promise<Order | null>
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
  login(address: string): Promise<Login>
  logout(): void
  preview(intent: Intent): Promise<Preview>
  submit(preview: Preview, queued: (hash: string) => void): Promise<Receipt>
}
export interface CouncilSDK {
  open(pin: Pin): Promise<CouncilClient>
}
