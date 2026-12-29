import { columns } from './councilColumns.js'
import { getTypeDef } from '@polkadot/types/create'
import type { Foundation, Role } from './foundation.js'
import type { Action } from './councilTypes.js'
import { deployedCode } from './foundationHeaders.js'
import { signatures } from './councilExplorerAbi.js'
import { argumentsFor, inputs } from './councilExplorerInputs.js'
import type { Explorer, ExplorerMethod, ExplorerValue, MethodKind } from './councilExplorerTypes.js'

type Method = keyof typeof signatures
const forms: Partial<Record<Method, Action[]>> = {
  'Birth.Recover': ['recoverBirth'],
  'Operations.ResumePurchase': ['resumePurchase'],
  'Recovery.Close': ['closeAction'],
  'Settlement.RetryPayment': ['retryPayment'],
  'Distribution.Deliver': ['deliverStock'],
  'Admission.Deliver': ['relay'],
  'Governance.RelayDecision': ['relay'],
  'Governance.Approve': ['technical', 'approve', 'joint'],
  'Governance.Propose': ['grant', 'revoke', 'replaceWorkshop', 'proposeLimits'],
  'Governance.UpdateLimits': ['scheduleLimits'],
  'Governance.CancelTreasuryBurn': ['cancelBurn'],
  'Governance.ScheduleTreasuryBurn': ['scheduleBurn'],
  'Governance.ScheduleWorldRules': ['scheduleRules'],
  'Governance.TransferReview': ['transferReview'],
  'Governance.EnrollVoter': ['enrollVoter'],
  'Governance.Vote': ['voteStage', 'voteMotion'],
  'Governance.Execute': ['execute'],
  'Governance.RelayPlan': ['relayPlan'],
  'Offices.Schedule': ['appoint', 'resign'],
  'Offices.Finish': ['finish', 'cancel'],
  'Stake.Lock': ['lockStake'],
  'Stake.Withdraw': ['withdrawStake'],
  'Succession.Relay': ['relayWorkshop'],
  'Succession.Seal': ['sealWorkshop'],
  'Vault.ConfirmBurn': ['confirmBurn'],
  'Vault.ExecuteBurn': ['executeBurn'],
  'Vault.TransferFinance': ['transferFinance'],
  'Vault.Deposit': ['deposit'],
  'Vault.Spend': ['spend'],
}
const deployment = new Set<Method>([
  'WorldAtlas.Begin',
  'Directory.Activate',
  'Directory.Deliver',
  'Registration.Attest',
])
const callbacks: Partial<Record<Method, string>> = {
  'Distribution.Facts': 'Land',
  'WorldActivity.Record': 'Resident / Land',
  'WorldCatalog.Publish': 'WorldRegistry (namespace 10)',
  'Directory.Attest': 'Registration',
  'Registration.Grant': 'Directory',
  'Admission.Decision': 'Governance',
  'Admission.Plan': 'Governance',
  'Admission.RecordSeal': 'Succession',
  'Admission.RecordAbort': 'Succession',
  'Access.Authorize': 'World / Land',
  'Access.Release': 'World / Land',
  'Access.Witness': 'World',
  'Settlement.ScheduleRules': 'Governance',
  'Placement.Decide': 'Resident',
  'Placement.Prepare': 'Resident',
  'Neighborhood.Presence': 'Message',
  'WorldMobility.Visit': 'Land',
  'WorldExploration.UpdateLimits': 'Governance',
  'Rounds.Sample': 'World',
  'Rounds.Settle': 'World',
  'Delivery.Accept': 'World',
  'Trade.InstallIssuer': 'WorldRegistry',
  'Trade.Settle': 'Workshop',
  'Conversation.SetWindows': 'Governance / WorldRegistry',
  'Governance.RecordAbort': 'WorldRegistry',
  'Governance.RecordSeal': 'WorldRegistry',
  'Succession.Activate': 'WorldRegistry',
  'Succession.Schedule': 'WorldRegistry',
  'Succession.Stage': 'Workshop (predecessor)',
  'Vault.CancelBurn': 'Governance',
  'Vault.ScheduleBurn': 'Governance',
}
function sectionFor(method: Method, role: Role) {
  if (/^(Program|Directory|Registration)\./.test(method)) return 0
  if (/^(Offices\.|Review.Nomination|Governance.TransferReview)/.test(method)) return 1
  if (/^(Settlement\.|Vault\.|Governance.\w*TreasuryBurn)/.test(method)) return 3
  if (role === 0 || role === 7 || role === 8 || method.startsWith('Succession.')) return 2
  return role === 6 ? 5 : 4
}
function kindFor(method: Method, output: string): MethodKind {
  if (method === 'Program.New') return 'constructor'
  if (deployment.has(method)) return 'deployment'
  if (callbacks[method]) return 'callback'
  if (output) return 'read'
  if (forms[method]) return 'write'
  if (/^(Partitions|WorldRecords|Records|Ledger|Positions)\./.test(method)) return 'game'
  if (
    /^(Birth|Residents|ResidentIdentity|WorldMobility|WorldExploration|Rounds|Operations|Trade|Conversation|Craft|Production)\./.test(
      method,
    )
  )
    return 'game'
  return 'write'
}

// Codec JSON switches large integers to hex. Normalize only the integer
// positions, leaving hashes, byte strings and user-authored text untouched.
function decimal(def: ReturnType<typeof getTypeDef>, value: ExplorerValue): ExplorerValue {
  const { type, sub } = def
  if (value === null) return null
  if (type === 'u64' || type === 'u128') {
    if (typeof value !== 'string' && !Number.isSafeInteger(value)) throw Error('EXPLORER_REPLY')
    return BigInt(value as string | number).toString()
  }
  if (!sub) return value
  if (!Array.isArray(sub) && type.startsWith('Option<')) return decimal(sub, value)
  if (!Array.isArray(value)) return value
  return value.map((item, index) => decimal(Array.isArray(sub) ? sub[index]! : sub, item))
}

export function explorer(client: Foundation): Explorer {
  const catalog = deployedCode.flatMap(({ pkg, headers }, index) => {
    const role = index as Role
    const peer = client.peers[role]
    const address = peer && /^0x[0-9a-f]{64}$/.test(peer) && !/^0x0+$/.test(peer) ? peer : null
    return (Object.keys(headers) as Method[]).map((method) => {
      const [signature, output] = signatures[method]
      const kind = kindFor(method, output)
      const fields = kind === 'read' ? inputs(signature) : []
      fields.forEach(Object.freeze)
      return Object.freeze({
        id: `${pkg}:${method}`,
        program: pkg,
        role,
        address,
        method,
        section: sectionFor(method, role),
        kind,
        source: callbacks[method] ?? kind,
        actions: Object.freeze(forms[method] ?? []),
        signature,
        fields: Object.freeze(fields),
        output: output || null,
        columns: columns[method],
        list: output.startsWith('Vec<'),
        wideAmounts: output.includes('u128'),
        preferred:
          [
            'Directory.Descriptor',
            'Offices.Current',
            'Governance.Latest',
            'Vault.Summary',
            'Residents.Census',
            'Conversation.Messages',
          ][sectionFor(method, role)] === method,
        hint:
          method === 'WorldClimate.ProjectCover'
            ? 'projection'
            : method === 'Conversation.Messages'
              ? 'conversation'
              : undefined,
        domain: ['world', 'offices', 'governance', 'finance', 'land', 'messages'][
          sectionFor(method, role)
        ],
      } satisfies ExplorerMethod)
    })
  })
  const routes = new Map(catalog.map((row) => [row.id, row]))
  return {
    catalog: Object.freeze(catalog),
    async inspect(at, id, values) {
      const row = routes.get(id)
      if (!row || row.kind !== 'read' || !row.output) throw Error('EXPLORER_READ_ONLY')
      if (!row.address) throw Error('EXPLORER_UNAVAILABLE')
      if (typeof at !== 'string' || !/^0x[0-9a-f]{64}$/.test(at)) throw Error('EXPLORER_BLOCK')
      const args = argumentsFor(client, row.fields, values)
      const snapshot = await client.snapshot(at)
      if (snapshot.at !== at || snapshot.peers[row.role] !== row.address)
        throw Error('EXPLORER_BLOCK')
      // The role and method come from the same deployed header object, never from caller data.
      const read = snapshot.raw as (
        role: Role,
        method: Method,
        output: string,
        args: string,
      ) => Promise<ExplorerValue>
      return decimal(getTypeDef(row.output), await read(row.role, row.method, row.output, args))
    },
  }
}
