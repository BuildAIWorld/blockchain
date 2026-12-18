// CLI only. Never import this module in the browser or API.
import { readFileSync, lstatSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { ApiPromise, Keyring, WsProvider } from '@polkadot/api'
import { cryptoWaitReady, mnemonicValidate, mnemonicToMiniSecret } from '@polkadot/util-crypto'
import { VARA_LOCAL } from '@myaiworld/vara'

// Gear 2.2.1 --dev. Neither the target nor the call can be overridden by .env.
const endpoint = 'ws://127.0.0.1:9944'
const unit = 10n ** 12n
const keyring = new Keyring({ type: 'sr25519', ss58Format: 137 })

function loadAccount() {
  const file = new URL('../.local/mnemonic-seed.txt', import.meta.url)
  const stat = lstatSync(file)
  if (!stat.isFile() || stat.size > 512 || (stat.mode & 0o077) !== 0) throw Error()
  const words = readFileSync(file, 'utf8').trim().split(/\s+/)
  if (words.length !== 12 || !mnemonicValidate(words.join(' '))) throw Error()
  const seed = mnemonicToMiniSecret(words.join(' '))
  try {
    return keyring.addFromSeed(seed)
  } finally {
    seed.fill(0)
  }
}

async function submit(tx, signer, expected) {
  let unsubscribe
  let timer
  try {
    return await new Promise((resolve, reject) => {
      timer = setTimeout(reject, 90000)
      tx.signAndSend(signer, ({ status, events, dispatchError, isError, txHash }) => {
        if (isError || dispatchError) return reject()
        if (!status.isFinalized) return
        if (!events.some(({ event }) => expected.is(event))) return reject()
        resolve({ block: status.asFinalized.toHex(), tx: txHash.toHex() })
      }).then((stop) => {
        unsubscribe = stop
      }, reject)
    })
  } finally {
    clearTimeout(timer)
    unsubscribe?.()
  }
}

let stage = '本地助记词校验，请检查文件是否存在、权限是否为 600 及 12 个单词是否有效'
let api, account, provider
try {
  await cryptoWaitReady()
  account = loadAccount()
  const challenge = new TextEncoder().encode('MyAIWorld local check ' + randomUUID())
  if (!account.verify(challenge, account.sign(challenge), account.publicKey)) throw Error()
  console.log('本地 sr25519 验签成功', account.address)
  stage = '连接或核验本机 Gear 2.2.1 --dev 节点'
  provider = new WsProvider(endpoint, false)
  await provider.connect()
  api = await ApiPromise.create({ provider, throwOnConnect: true, noInitWarn: true })
  if (
    api.genesisHash.toHex() !== VARA_LOCAL ||
    !(await api.rpc.system.chainType()).isDevelopment ||
    api.runtimeVersion.specName.toString() !== 'vara-testnet' ||
    api.registry.chainTokens[0] !== 'TVARA' ||
    api.registry.chainDecimals[0] !== 12
  )
    throw Error()
  const balance = async () => (await api.query.system.account(account.address)).data.free.toBigInt()
  if ((await balance()) < 2n * unit) {
    stage = '从本地开发账户 Alice 领取 TVARA'
    const alice = keyring.addFromUri('//Alice')
    const tx = api.tx.balances.transferKeepAlive(account.address, 10n * unit)
    await submit(tx, alice, api.events.balances.Transfer)
    console.log('本机开发链已发放 10 TVARA')
  }
  stage = '测试账户提交备注并等待最终确认'
  const remark = api.tx.system.remarkWithEvent('MyAIWorld local smoke test')
  const receipt = await submit(remark, account, api.events.system.Remarked)
  console.log('本机开发链备注已最终确认', receipt)
  const free = await balance()
  console.log('本地余额', `${free / unit}.${String(free % unit).padStart(12, '0')} TVARA`)
} catch {
  // Never echo errors from secret parsing or a signer.
  console.error('失败', stage)
  process.exitCode = 1
} finally {
  account?.lock()
  await (api ?? provider)?.disconnect()
}
