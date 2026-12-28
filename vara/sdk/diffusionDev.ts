// Private multi-account DEV adapter. Never exported from an npm entry point.
import { foundationAbi, openFoundation, type Connection } from './foundation.js'
import { mapAbi } from './foundationTiles.js'

type TestJournal = {
  verified: boolean
  first: string
  abiHash: string
  peers: string[]
  pin: {
    abi: number
    deployment: number
    network: string
    block: string
    codes: string[]
    birth: string
    root: { address: string; origin: string; project: string }
  }
}

export async function openDiffusion(connection: Connection, journal: TestJournal) {
  const { api } = connection
  const { pin, peers, first, verified, abiHash } = structuredClone(journal)
  if (
    !verified ||
    'control' in pin ||
    pin.abi !== mapAbi ||
    pin.deployment !== mapAbi ||
    pin.network !== api.genesisHash.toHex() ||
    first !== pin.block ||
    first !== (await api.rpc.chain.getBlockHash(1)).toHex() ||
    peers.length !== 11 ||
    pin.birth !== peers[3] ||
    abiHash !== foundationAbi(pin.codes)
  )
    throw Error('TEST_BINDING')
  const client = await openFoundation(connection, {
    registry: pin.root.address,
    world: pin.root.origin,
  })
  if (
    !client.charter ||
    client.project !== pin.root.project ||
    peers.some((key, i) => key !== client.peers[i])
  )
    throw Error('TEST_MANIFEST')
  return client
}
