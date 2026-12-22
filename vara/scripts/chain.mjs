import { ApiPromise, Keyring, WsProvider } from '@polkadot/api'
import { VARA_LOCAL, VaraReader, varaConfig } from '@myaiworld/vara'

export async function onDev(action, port = 9944) {
  if (![9944, 19945, 19946].includes(port)) throw Error('Unexpected DEV endpoint')
  const config = varaConfig()
  if (config.environment !== 'dev') throw Error('Dev only')
  if (port === 9944) await new VaraReader(config).status()
  const ws = new WsProvider('ws://127.0.0.1:' + port, false)
  try {
    await ws.connect()
    const api = await ApiPromise.create({ provider: ws, noInitWarn: true, throwOnConnect: true })
    if (
      api.genesisHash.toHex() !== VARA_LOCAL ||
      (await api.rpc.system.chainType()).toString() !== 'Development'
    )
      throw Error('Wrong network')
    const keyring = new Keyring({ type: 'sr25519' })
    const [alice, aurora, solara, operator] = ['Alice', 'Bob', 'Charlie', 'Dave'].map((name) =>
      keyring.addFromUri('//' + name),
    )
    await action({ api, ws, keyring, alice, aurora, solara, operator })
  } finally {
    await ws.disconnect()
  }
}

export async function submit(tx, pair, finalized, included) {
  let unsubscribe, timer
  try {
    return await new Promise((resolve, reject) => {
      timer = setTimeout(() => reject(Error('Finality timeout')), 90000)
      tx.signAndSend(pair, (result) => {
        if (result.dispatchError?.isModule) {
          const { section, name } = result.dispatchError.registry.findMetaError(
            result.dispatchError.asModule,
          )
          return reject(Error(section + '.' + name))
        }
        if (result.isError || result.dispatchError)
          return reject(Error(result.dispatchError?.toString() || result.status.type))
        if (result.status.isInBlock) included?.(result.status.asInBlock.toHex())
        if (result.status.isFinalized) {
          finalized?.(result.status.asFinalized.toHex())
          resolve(result.events.map((row) => row.event))
        }
      }).then((stop) => {
        unsubscribe = stop
      }, reject)
    })
  } finally {
    clearTimeout(timer)
    unsubscribe?.()
  }
}
