import type { NetworkStatus, WorldConfig } from '@myaiworld/protocol'
import { DEV_WS, VARA_LOCAL, VARA_TESTNET } from './config.js'
import { gameEndpoint } from './gameEndpoint.js'
import {
  deploymentVersion,
  moduleCodes,
  registryPin,
  wildernessProgram as program,
  worldOrigin,
} from './genesisDeployment.js'

export function target(pin: typeof gameEndpoint) {
  const local = pin.environment === 'dev'
  if (typeof pin.rpc !== 'string' || pin.rpc.trim() !== pin.rpc) throw Error('NETWORK_PIN')
  const endpoint = new URL(pin.rpc)
  if (
    local
      ? pin.rpc !== DEV_WS
      : pin.environment !== 'test' ||
        endpoint.protocol !== 'wss:' ||
        !/^wss:\/\/[a-z0-9.-]+(?::[0-9]+)?(?:\/[a-z0-9._~/-]*)?$/i.test(pin.rpc) ||
        !endpoint.hostname.includes('.') ||
        /^(?:localhost|[0-9.]+)$/.test(endpoint.hostname) ||
        endpoint.username ||
        endpoint.password ||
        endpoint.search ||
        endpoint.hash
  )
    throw Error('NETWORK_PIN')
  return { genesis: local ? VARA_LOCAL : VARA_TESTNET, local, rpc: pin.rpc }
}
export const network = Object.freeze(target(gameEndpoint))
export const gameConfig: WorldConfig = {
  environment: gameEndpoint.environment,
  continent: 'vara',
  symbol: 'TVARA',
}
export function verifyTarget() {
  if (
    deploymentVersion !== 23 ||
    !registryPin ||
    registryPin.origin !== worldOrigin ||
    program !== worldOrigin ||
    moduleCodes.length !== 2
  )
    throw Error('WORLD_PIN')
}

// Finality drives refresh. No session, cookies or presence broadcasts.
export function watchNetwork(show: (status: NetworkStatus | null) => void) {
  return watchFinality(show, program)
}
export function watchFinality(
  show: (status: NetworkStatus | null) => void,
  address: string,
  first?: string,
  world?: string,
) {
  let active = true,
    generation = 0,
    close: (() => void) | undefined,
    restart: ReturnType<typeof setTimeout>,
    watchdog: ReturnType<typeof setTimeout>
  async function open() {
    const id = ++generation
    function lost() {
      if (!active || id !== generation) return
      ++generation
      clearTimeout(watchdog)
      close?.()
      close = undefined
      show(null)
      restart = setTimeout(open, 3000)
    }
    function arm() {
      clearTimeout(watchdog)
      watchdog = setTimeout(lost, 45000)
    }
    arm()
    try {
      if (!first) verifyTarget()
      const { connectReader } = await import('./transactions.js')
      if (!active || id !== generation) return
      const reader = await connectReader(
        { network: 'vara', genesis: network.genesis },
        address,
        true,
      )
      if (!active || id !== generation) return reader.close()
      const { api } = reader.registry
      let stop: (() => void) | undefined
      close = () => {
        stop?.()
        reader.close()
      }
      api.once('disconnected', lost)
      if (first && (await api.rpc.chain.getBlockHash(1)).toHex() !== first) throw Error('DEV_CHAIN')
      if (world) {
        const { openFoundation } = await import('./foundation.js')
        await openFoundation(reader.registry, { registry: address, world })
        if (!active || id !== generation) return reader.close()
      }
      const name = (await api.rpc.system.chain()).toString()
      let height = -1
      stop = await api.rpc.chain.subscribeFinalizedHeads((header) => {
        if (!active || id !== generation || header.number.toNumber() <= height) return
        height = header.number.toNumber()
        arm()
        show({
          network: 'vara',
          name,
          genesisHash: network.genesis,
          finalizedHeight: height,
          finalizedHash: header.hash.toHex(),
          symbol: 'TVARA',
          decimals: 12,
          checkedAt: new Date().toISOString(),
        })
      })
      if (!active || id !== generation) stop()
    } catch {
      lost()
    }
  }
  void open()
  return () => {
    active = false
    clearTimeout(watchdog)
    clearTimeout(restart)
    close?.()
  }
}
