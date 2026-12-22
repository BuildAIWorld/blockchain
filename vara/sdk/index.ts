import type { ChainReader, NetworkStatus } from '@myaiworld/protocol'

import { varaConfig } from './config.js'
export * from './config.js'

export { varaIdentity } from './identity.js'

const hash = /^0x[a-f0-9]{64}$/i

export class VaraReader implements ChainReader {
  readonly network = 'vara'
  constructor(
    private readonly config = varaConfig(),
    private readonly request: typeof fetch = fetch,
  ) {}

  async status(): Promise<NetworkStatus> {
    const signal = AbortSignal.timeout(10000)
    const query = async (calls: [string, unknown[]][]) => {
      const response = await this.request(this.config.endpoint, {
        method: 'POST',
        redirect: 'error',
        signal,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(
          calls.map(([method, params], id) => ({
            jsonrpc: '2.0',
            id,
            method,
            params,
          })),
        ),
      })
      if (!response.ok) throw Error('RPC unavailable')
      const data: unknown = await response.json()
      if (!Array.isArray(data) || data.length !== calls.length) throw Error('Invalid RPC batch')
      return calls.map((_, id): unknown => {
        const msg = data.find((row) => row?.id === id)
        if (msg?.jsonrpc !== '2.0' || msg.error || msg.result == null)
          throw Error('Invalid RPC response')
        return msg.result
      })
    }
    const [genesis, name, props, head] = await query([
      ['chain_getBlockHash', [0]],
      ['system_chain', []],
      ['system_properties', []],
      ['chain_getFinalizedHead', []],
    ])
    if (genesis !== this.config.genesis) throw Error('Unexpected genesis hash')
    if (
      typeof name !== 'string' ||
      typeof head !== 'string' ||
      !hash.test(head) ||
      !props ||
      typeof props !== 'object' ||
      !('tokenSymbol' in props) ||
      props.tokenSymbol !== this.config.symbol ||
      !('tokenDecimals' in props) ||
      props.tokenDecimals !== 12 ||
      (this.config.environment === 'dev' && name !== 'Development')
    )
      throw Error('Invalid network metadata')
    const [header] = await query([['chain_getHeader', [head]]])
    if (
      !header ||
      typeof header !== 'object' ||
      !('number' in header) ||
      typeof header.number !== 'string' ||
      !/^0x[0-9a-f]+$/i.test(header.number) ||
      !Number.isSafeInteger(Number(header.number))
    )
      throw Error('Invalid header')
    return {
      network: this.network,
      name,
      genesisHash: this.config.genesis,
      finalizedHeight: Number(header.number),
      finalizedHash: head,
      symbol: this.config.symbol,
      decimals: props.tokenDecimals,
      checkedAt: new Date().toISOString(),
    }
  }
}

export { openFoundation, type Foundation, type FoundationPin } from './foundation.js'
export {
  surveyEvidence,
  conditionsAt,
  residentAt,
  accountsAt,
  councilAt,
  motionAt,
} from './foundationRead.js'
export { gameQuote, type GameAction } from './foundationActions.js'
export { gameReceipt } from './foundationReceipt.js'
