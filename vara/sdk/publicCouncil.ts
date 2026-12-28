import { open } from './foundationCouncil.js'
import { selectedNetwork } from './selectedNetwork.js'
import type { NetworkSelection } from './networks.js'
import { plotGrid } from './plotGrid.js'
export { plotGrid }
export { address } from './address.js'
export type { NetworkSelection } from './networks.js'

// Suitable for a bookmark comparison only. Capabilities come from the verified client.
export function councilTarget(selection: NetworkSelection) {
  return selectedNetwork(selection, 'council').target
}

export async function createCouncilClient(selection: NetworkSelection) {
  const { pin, target } = selectedNetwork(selection, 'council')
  const client = await open(pin)
  // open() keeps its own copy. Display and permission hints cannot change the binding.
  return { ...client, plotGrid, target, deployment: pin }
}

export {
  permissions,
  votingTerms,
  ledgerOptions,
  supportsManagement,
  programs,
  ledgerRole,
  motionKind,
  groupThreshold,
  officeName,
} from './councilCapabilities.js'
export { nested } from './councilColumns.js'
export { prepareRuleSchedule } from './councilManagement.js'
export type CouncilClient = Awaited<ReturnType<typeof createCouncilClient>>
export type * from './councilTypes.js'
export type * from './councilExplorerTypes.js'
