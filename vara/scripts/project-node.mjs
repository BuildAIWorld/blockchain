// Only a temporary, loopback-only Development node. Never accept an external endpoint.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { setTimeout as sleep } from 'node:timers/promises'
import { ApiPromise, Keyring, WsProvider } from '@polkadot/api'
import { VARA_LOCAL } from '@myaiworld/vara'
import { installGear } from '../node/gear.mjs'
import { finalized } from './project-control.mjs'

export async function withProjectNode(run, rpc = 0) {
  assert(
    rpc === 0 || rpc === 9944 || rpc === 19945 || rpc === 19946,
    'Only the isolated preview port is supported',
  )
  const child = spawn(
    installGear(),
    [
      '--dev',
      '--tmp',
      '--reserved-only',
      '--no-mdns',
      '--no-prometheus',
      '--no-telemetry',
      '--rpc-methods',
      'Safe',
      '--listen-addr',
      '/ip4/127.0.0.1/tcp/0',
      '--rpc-port',
      String(rpc),
      '-linfo',
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] },
  )
  let api
  const stop = () => child.kill('SIGINT')
  process.once('exit', stop)
  try {
    const port = await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(Error('No temporary RPC server')), 30000)
      child.once('error', reject)
      child.once('exit', () => {
        clearTimeout(timeout)
        reject(Error('Test node exited'))
      })
      let output = ''
      child.stderr.on('data', (data) => {
        output = (output + data).slice(-4096)
        const match = output.match(/Running JSON-RPC server: addr=127[.]0[.]0[.]1:(\d+)/)
        if (match) {
          clearTimeout(timeout)
          resolve(match[1])
        }
      })
    })
    if (rpc) assert.equal(Number(port), rpc, 'Preview RPC port is busy')
    const ws = new WsProvider('ws://127.0.0.1:' + port)
    api = await ApiPromise.create({
      provider: ws,
      noInitWarn: true,
      throwOnConnect: true,
    })
    while ((await finalized(api)).height < 1) await sleep(1000)
    const keyring = new Keyring({ type: 'sr25519' })
    const alice = keyring.addFromUri('//Alice')
    assert.equal(api.genesisHash.toHex(), VARA_LOCAL)
    assert.equal((await api.rpc.system.chainType()).toString(), 'Development')
    const [aurora, solara, operator] = ['Bob', 'Charlie', 'Dave'].map((name) =>
      keyring.addFromUri('//' + name),
    )
    await run({ api, ws, keyring, alice, aurora, solara, operator }, child)
  } finally {
    stop()
    process.off('exit', stop)
    await api?.disconnect()
  }
}
