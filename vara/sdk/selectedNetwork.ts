import { deployment, revision } from './networkBinding.js'
import { directCondition, type NetworkSelection } from './networks.js'
import { VARA_LOCAL, DEV_WS } from './config.js'

export function selectedNetwork(selection: NetworkSelection, entry: 'game' | 'council') {
  if (
    !selection ||
    typeof selection !== 'object' ||
    Reflect.ownKeys(selection).length !== 1 ||
    !Object.hasOwn(selection, 'environment')
  )
    throw Error('NETWORK_SELECTION')
  directCondition(selection.environment)
  const pin = deployment()
  if (!pin || pin.network !== VARA_LOCAL) throw Error('WORLD_UNCONFIGURED')
  // Node can perform read-only game preflight without a DOM. The Council is browser-only.
  const site = globalThis.location?.origin
  if (entry === 'council' || typeof window !== 'undefined' || site !== undefined) {
    const allowed =
      entry === 'game'
        ? ['http://127.0.0.1:4177', 'http://127.0.0.1:5173']
        : ['http://127.0.0.1:4178', 'http://127.0.0.1:5178']
    if (!allowed.includes(site)) throw Error('LOCAL_ONLY')
  }
  return {
    pin,
    target: Object.freeze({
      environment: 'dev' as const,
      rpc: DEV_WS,
      genesis: pin.network,
      first: pin.block,
      registry: pin.root.address,
      world: pin.root.origin,
      abi: pin.abi,
      release: pin.deployment,
      revision,
    }),
  }
}
