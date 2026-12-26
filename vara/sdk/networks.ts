import { VARA_LOCAL, VARA_TESTNET, VARA_MAINNET } from './config.js'

// This is the only public entry used by build tools. No world keys, addresses or I/O.
export const varaNetworks = Object.freeze({
  dev: Object.freeze({ genesis: VARA_LOCAL, symbol: 'TVARA', deployed: true }),
  test: Object.freeze({ genesis: VARA_TESTNET, symbol: 'TVARA', deployed: false }),
  main: Object.freeze({ genesis: VARA_MAINNET, symbol: 'VARA', deployed: false }),
})
export type VaraEnvironment = keyof typeof varaNetworks
export type NetworkSelection = { readonly environment: VaraEnvironment }

export function directCondition(environment: unknown) {
  if (environment === 'test' || environment === 'main') throw Error('WORLD_UNCONFIGURED')
  if (environment !== 'dev') throw Error('NETWORK_UNSUPPORTED')
  return 'myaiworld-vara-dev' as const
}
