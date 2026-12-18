import type { Passport, PassportReceipt } from '@myaiworld/protocol'
import { decodeAddress } from '@polkadot/util-crypto'
import { u8aToHex } from '@polkadot/util'
import { purchasePayload, price, type Registry } from './registry.js'

// DEV keeps block bodies after historic state is pruned. Read timestamp.set
// from the finalized chain, without a historical runtime/state query.
export async function receiptFor(
  registry: Registry,
  index: number,
  book: Passport,
): Promise<PassportReceipt> {
  const { api, ws, program, owner } = registry
  if (owner !== book.owner || index < 0) throw Error('Invalid owner or issuer')
  let lo = 1,
    hi = (await api.rpc.chain.getHeader(await api.rpc.chain.getFinalizedHead())).number.toNumber()
  while (lo <= hi) {
    const height = Math.floor((lo + hi) / 2)
    const blockHash = await ws.send<string>('chain_getBlockHash', [height])
    const raw = await ws.send<{ block: { extrinsics: string[] } }>('chain_getBlock', [blockHash])
    const txs = raw.block.extrinsics.map((raw) => api.createType('Extrinsic', raw))
    const stamp = txs.find((tx) => tx.method.section === 'timestamp' && tx.method.method === 'set')
    const time = Number(stamp?.method.args[0]?.toString())
    if (!Number.isSafeInteger(time)) throw Error('Missing timestamp')
    if (time < book.issuedAt) lo = height + 1
    else if (time > book.issuedAt) hi = height - 1
    else {
      // A queued message may execute in a later block. Only link an exact,
      // unambiguous signed purchase, never infer a tx hash from its block.
      const payload = purchasePayload(index, book, program)
      const matches = txs.filter((tx) => {
        if (!tx.isSigned || tx.method.section !== 'gear' || tx.method.method !== 'sendMessage')
          return false
        const [to, data, , value] = tx.method.args
        return (
          to?.toHex() === program &&
          data?.toHex() === payload &&
          value?.toString() === String(price) &&
          u8aToHex(decodeAddress(tx.signer.toString())) === owner
        )
      })
      return {
        height,
        blockHash,
        transaction: matches.length === 1 ? matches[0]!.hash.toHex() : undefined,
      }
    }
  }
  throw Error('Issuance block unavailable')
}
