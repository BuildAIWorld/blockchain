import type { WalletAdapter, WalletAccount } from '@myaiworld/protocol'

interface Extension {
  enable(app: string): Promise<{
    accounts: {
      get(): Promise<WalletAccount[]>
      subscribe?(notify: (accounts: WalletAccount[]) => void): () => void
    }
    signer?: {
      signRaw?(input: {
        address: string
        data: string
        type: 'bytes'
      }): Promise<{ signature: string }>
    }
  }>
}
declare global {
  interface Window {
    injectedWeb3?: Record<string, Extension>
  }
}

export const varaWallet: WalletAdapter = {
  names: () => Object.keys(window.injectedWeb3 ?? {}),
  async connect(name, genesis) {
    const source = window.injectedWeb3?.[name]
    if (!source) throw Error('WALLET_UNAVAILABLE')
    const { accounts, signer } = await source.enable('MyAIWorld')
    const compatible = (list: WalletAccount[]) =>
      list.filter((a) => a.address && (!a.genesisHash || a.genesisHash === genesis))
    return {
      accounts: compatible(await accounts.get()),
      subscribe: accounts.subscribe
        ? (notify) => accounts.subscribe!((list) => notify(compatible(list)))
        : undefined,
      async sign(address, message) {
        if (!signer?.signRaw) throw Error('SIGNING_UNAVAILABLE')
        const data =
          '0x' +
          Array.from(new TextEncoder().encode(message), (b) =>
            b.toString(16).padStart(2, '0'),
          ).join('')
        const { signature } = await signer.signRaw({ address, data, type: 'bytes' })
        return signature
      },
    }
  },
}
