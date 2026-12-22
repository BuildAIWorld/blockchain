// Each entry is an observable behavior, not a requirement to keep the old route.
import assert from 'node:assert/strict'

const routes = [
  ['F01', 'A01', 'World', 'grid', 'GridManifest Locate'],
  ['F01', 'A01', 'World', 'genesis', 'Territory'],
  ['F02', 'A02', 'Environment', 'sky', 'EnvironmentManifest SkyAt'],
  ['F03', 'A02', 'Environment', 'climate', 'ClimateManifest EnvironmentAt RegionalWeather'],
  ['F04', 'A01', 'World', 'surface', 'SurfaceAt'],
  ['F04', 'A01', 'World', 'atlas', 'Chunk Origin'],
  ['F04', 'A01', 'World', 'genesis', 'Config Page'],
  ['F05', 'A03', 'Resident', 'birth', 'Binding Born'],
  ['F05', 'A03', 'Resident', 'selection', 'BornEdition EditionBinding'],
  [
    'F05',
    'A03',
    'Resident',
    'resident',
    'ApproveProof BirthOf ChangeAt ConsumeProof ControlOf IdentityInfo ProofOf ResidentOf RevokeProof',
  ],
  [
    'F05',
    'A03',
    'Resident',
    'genesis',
    'Account BalanceOf BirthRules CanAct Census Controller Enroll ExpireOffer Handover HandoverFee Handovers OfferTerms OwnerOf Protect Protection Resident TokenMetadata TokenOf TransferAt',
  ],
  ['F06', 'A04', 'World', 'atlas', 'ClosedRound'],
  [
    'F06',
    'A04',
    'World',
    'mobility',
    'Journey Move Position QuoteRoute TravelManifest TravelTotals',
  ],
  ['F06', 'A04', 'World', 'exploration', 'Exploration MoveAndRegister Register SurveyLimits'],
  ['F06', 'A04', 'World', 'genesis', 'Evidence Expire RoundTerms Settle Status'],
  ['F06', 'A04', 'World', 'genesis', 'Register', 'reject unsigned origin'],
  [
    'F07',
    'A05',
    'Land',
    'genesis',
    'Buy EstateOrder Harvest Inventory PrepareLand Resources Supply Title',
  ],
  ['F07', 'A05', 'Land', 'genesis', 'RehearseEstate RehearseZone', 'rehearsal'],
  ['F08', 'A06', 'Catalog', 'catalog', 'AuthorizePublisher', 'rehearsal'],
  [
    'F08',
    'A06',
    'Catalog',
    'catalog',
    'BirthEdition CatalogInfo EditionOf Namespace Publish TypeAt',
  ],
  ['F08', 'A06', 'Resident', 'catalog', 'EnrollEdition'],
  [
    'F08',
    'A06',
    'Land',
    'trade',
    'InstallIssuer Issuer LatestOrder Release Reserve Settle TradeOrder',
  ],
  ['F08', 'A06', 'Workshop', 'workshop', 'New Bind Item Make'],
  ['F08', 'A06', 'Workshop', 'production', 'Balance Collect Policy Source'],
  ['F08', 'A06', 'Workshop', 'succession', 'Activate History Relay Schedule Seal Stage State'],
  ['F09', 'A07', 'World', 'neighborhood', 'Activity District Presence'],
  ['F09', 'A07', 'Message', 'message', 'New Binding Messages Rate Say'],
  ['F10', 'A10', 'WorldRegistry', 'birth', 'New Grant Registration RequestBinding'],
  [
    'F10',
    'A10',
    'WorldRegistry',
    'genesis',
    'New Grant Registration RequestBinding Manifest Modules ObjectId',
  ],
  [
    'F10',
    'A10',
    'WorldRegistry',
    'worldRegistry',
    'New Activate AttestBirth AttestLedger Descriptor',
  ],
  [
    'F10',
    'A08',
    'WorldRegistry',
    'admission',
    'AttestIssuer Nominate Proposal RelayIssuer RevokeIssuer',
  ],
  ['F10', 'A10', 'affected ledger', 'genesis', 'Lifecycle RuleVersion Rules'],
  [
    'F10',
    'A10',
    'affected ledger',
    'genesis',
    'Announce Archive Checkpoint Pause ScheduleRules',
    'rehearsal',
  ],
  [
    'F11',
    'A08',
    'Governance',
    'governance',
    'Approve Ballots EnrollVoter Execute Latest Mandate Motion Propose RecordAbort RecordSeal RelayPlan TransferReview Transition Vote Voter Writer',
  ],
  ['F11', 'A08', 'Governance', 'office', 'Change Current Finish Schedule'],
  ['F11', 'A08', 'Governance', 'review', 'Nomination Preimage'],
  ['F11', 'A08', 'VotingBond', 'bond', 'New Lock Position Withdraw'],
  ['F12', 'A09', 'booking ledger', 'genesis', 'Money Order OrderTerms Receipt RetryPayment'],
]

export async function inventory() {
  const actual = new Map()
  for (const file of [
    'birth',
    'genesis',
    'neighborhood',
    'message',
    'worldRegistry',
    'workshop',
    'bond',
  ]) {
    const services = await import('../dist/' + file + 'Headers.js')
    for (const [key, methods] of Object.entries(services)) {
      if (!key.endsWith('Headers')) continue
      for (const [method, header] of Object.entries(methods)) {
        const route = key.slice(0, -7) + '.' + method
        assert(!actual.has(route), route)
        actual.set(route, { file, header })
      }
    }
  }
  const list = []
  for (const [requirement, scenario, owner, service, methods, restriction] of routes) {
    for (const name of methods.split(' ')) {
      const route = service + '.' + name
      const meta = actual.get(route)
      assert(meta, 'duplicate or missing route ' + route)
      actual.delete(route)
      list.push({ route, ...meta, requirement, scenario, owner, restriction })
    }
  }
  assert.deepEqual([...actual.keys()], [])
  return list
}

if (import.meta.main) console.log(JSON.stringify(await inventory(), null, 2))
