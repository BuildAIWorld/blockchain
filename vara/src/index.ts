import type { Network, NetworkStatus } from '@myaiworld/protocol'

/** No signer, account storage, arbitrary RPC proxy or transaction methods. */
export interface ChainReader {
  readonly network: Network
  status(): Promise<NetworkStatus>
}

const hash = /^0x[a-f0-9]{64}$/i
export const VARA_MAINNET = '0xfe1b4c55fd4d668101126434206571a7838a8b6b93a6d1b95d607e78e6c53763'
// Pinned to the isolated development chain of Gear 2.2.1.
export const VARA_LOCAL = '0x93fc79b37efe4477a92c1c1fb03b58026921fc0221bc0a7331e0f88bcaea84ea'

export class VaraReader implements ChainReader {
  readonly network = 'vara'
  constructor(
    private readonly endpoint = 'https://rpc.vara.network',
    private readonly expectedGenesis = VARA_MAINNET,
    private readonly request: typeof fetch = fetch,
  ) {
    if (!hash.test(expectedGenesis)) throw Error('Invalid VARA_GENESIS_HASH')
    const { protocol, hostname } = new URL(endpoint)
    if (
      protocol !== 'https:' &&
      !(protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(hostname))
    ) {
      throw Error('Expected HTTPS or a loopback HTTP endpoint')
    }
  }

  async status(): Promise<NetworkStatus> {
    const signal = AbortSignal.timeout(10000)
    const query = async (calls: [string, unknown[]][]) => {
      const response = await this.request(this.endpoint, {
        method: 'POST',
        redirect: 'error',
        signal,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(
          calls.map(([method, params], id) => ({ jsonrpc: '2.0', id, method, params })),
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
    if (genesis !== this.expectedGenesis) throw Error('Unexpected genesis hash')
    if (
      typeof name !== 'string' ||
      typeof head !== 'string' ||
      !hash.test(head) ||
      !props ||
      typeof props !== 'object' ||
      !('tokenSymbol' in props) ||
      typeof props.tokenSymbol !== 'string' ||
      !('tokenDecimals' in props) ||
      (genesis === VARA_LOCAL && (props.tokenSymbol !== 'TVARA' || props.tokenDecimals !== 12)) ||
      typeof props.tokenDecimals !== 'number' ||
      !Number.isInteger(props.tokenDecimals)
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
      genesisHash: this.expectedGenesis,
      finalizedHeight: Number(header.number),
      finalizedHash: head,
      symbol: props.tokenSymbol,
      decimals: props.tokenDecimals,
      checkedAt: new Date().toISOString(),
    }
  }
}
