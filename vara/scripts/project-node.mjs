// Only a temporary, loopback-only Development node. Never accept an external endpoint.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { ApiPromise, Keyring, WsProvider } from '@polkadot/api'
import { VARA_LOCAL } from '@myaiworld/vara'
import { installGear } from '../node/gear.mjs'
import { finalized } from './project-control.mjs'

export async function withProjectNode(run, rpc = 0, trace) {
  return nodeSession(run, rpc, ['--tmp'], trace)
}

// Both processes share only a disposable database. No caller-supplied path or port.
export async function withRestart(before, after, trace) {
  const { mkdtempDisposableSync } = await import('node:fs')
  const directory = mkdtempDisposableSync(join(tmpdir(), 'maw-restart-'))
  try {
    const db = ['--base-path', directory.path]
    const checkpoint = await nodeSession(before, 0, db, trace)
    return await nodeSession((ctx) => after(ctx, checkpoint), 0, db, trace)
  } finally {
    directory.remove()
  }
}

async function nodeSession(run, rpc, storage, trace) {
  assert(
    rpc === 0 || rpc === 9944 || rpc === 19945 || rpc === 19946,
    'Only the isolated preview port is supported',
  )
  const child = spawn(
    installGear(),
    [
      '--dev',
      ...storage,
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
      trace
        ? '-linfo,gear=trace,pallet_gear=trace,runtime::gear=trace,core_processor=trace'
        : '-linfo',
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] },
  )
  let api
  const closed = new Promise((resolve) => child.once('close', resolve))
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
        trace?.(data)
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
    return await run({ api, ws, keyring, alice, aurora, solara, operator }, child)
  } finally {
    stop()
    process.off('exit', stop)
    await api?.disconnect()
    await closed
  }
}
