// Isolated development chain. Only use the child node or a pinned second world on the same local chain.
import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import { existsSync, readFileSync, mkdirSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import { ApiPromise, Keyring, WsProvider } from '@polkadot/api'
import { VARA_LOCAL } from '../dist/config.js'
import { checkDevIdle } from './chain.mjs'
import { installGear, args } from '../node/gear.mjs'
import { finalized } from './project-control.mjs'

const extra = process.argv.includes('--council-extra')
export const manifestPath = extra ? '.local/council-extra.json' : '.local/council.json'
function identities(api, ws) {
  const keyring = new Keyring({ type: 'sr25519' })
  const [alice, aurora, solara, operator] = ['Alice', 'Bob', 'Charlie', 'Dave'].map((name) =>
    keyring.addFromUri('//' + name),
  )
  return { api, ws, keyring, alice, aurora, solara, operator }
}
export async function councilNode(deploy) {
  await checkDevIdle()
  assert(!process.env.CARGO_TARGET_DIR, 'Use the verified per-program target directories')
  execFileSync(process.execPath, ['scripts/check-foundations.mjs'], { stdio: 'inherit' })
  if (extra) {
    assert(!existsSync(manifestPath), 'Secondary world already deployed')
    const { connectCouncil, councilRead } = await import('../dist/councilRead.js')
    const pin = JSON.parse(readFileSync('.local/council.json', 'utf8'))
    const reg = await connectCouncil(pin)
    try {
      await councilRead(reg, pin).snapshot()
      await deploy(identities(reg.api, reg.ws))
    } finally {
      await reg.api.disconnect()
    }
    return
  }
  mkdirSync('.local', { recursive: true })
  const params = [...args, '-linfo']
  params[params.indexOf('--base-path') + 1] = '.local/council-chain'
  params[params.indexOf('--rpc-port') + 1] = '19944'
  params[params.indexOf('--rpc-cors') + 1] = 'http://127.0.0.1:5178,http://127.0.0.1:4178'
  const child = spawn(installGear(), params, { stdio: ['ignore', 'ignore', 'pipe'] })
  const stop = () => child.kill('SIGINT')
  process.once('exit', stop)
  process.once('SIGTERM', stop)
  process.once('SIGINT', stop)
  const exit = new Promise((resolve) => child.once('exit', resolve))
  let api
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error('Node startup timeout')), 45000)
      const fail = (error) => {
        clearTimeout(timer)
        reject(error)
      }
      child.once('error', fail)
      exit.then(() => fail(Error('Isolated node stopped')))
      let log = ''
      child.stderr.on('data', (data) => {
        log = (log + data).slice(-4096)
        const port = log.match(/Running JSON-RPC server: addr=127\.0\.0\.1:(\d+)/)
        if (port) {
          clearTimeout(timer)
          if (port[1] !== '19944') return fail(Error('Port 19944 is busy'))
          resolve()
        }
      })
    })
    const ws = new WsProvider('ws://127.0.0.1:19944', false)
    await ws.connect()
    api = await ApiPromise.create({ provider: ws, noInitWarn: true, throwOnConnect: true })
    assert.equal(api.genesisHash.toHex(), VARA_LOCAL)
    assert.equal((await api.rpc.system.chainType()).toString(), 'Development')
    while ((await finalized(api)).height < 1) await sleep(1000)
    if (!existsSync(manifestPath)) {
      await deploy(identities(api, ws))
    }
    const pin = JSON.parse(readFileSync(manifestPath, 'utf8'))
    assert.equal((await api.rpc.chain.getBlockHash(1)).toHex(), pin.block, 'Foreign chain')
    const { councilRead, validatePin } = await import('../dist/councilRead.js')
    const { verifyPure } = await import('../dist/councilFinance.js')
    const { emptyAddress } = await import('../dist/lifecycle.js')
    validatePin(pin)
    const reg = {
      api,
      ws,
      program: pin.root.origin,
      root: pin.root,
      owner: emptyAddress,
      deployment: pin.deployment,
    }
    verifyPure(reg, pin)
    await councilRead(reg, pin).snapshot()
    console.log('Council DEV ready', pin.root.origin)
    await api.disconnect()
    await exit
  } finally {
    await api?.disconnect()
    stop()
  }
}
