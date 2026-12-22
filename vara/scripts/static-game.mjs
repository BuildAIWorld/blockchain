// Only public deployment data. This never connects to a wallet or uploads a program.
import { readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'
import { VARA_TESTNET } from '../dist/config.js'
import { network, target, verifyTarget, watchNetwork } from '../dist/direct.js'
import { neighborhoodCode } from '../dist/neighborhood.js'
import { openGenesis } from '../dist/genesis.js'
import baseline from './foundations.json' with { type: 'json' }

export function pins(input) {
  const { genesis, rpc, registry, world, message, project, block, index } = input
  assert.deepEqual(Object.keys(input).sort(), [
    'block',
    'genesis',
    'index',
    'message',
    'project',
    'registry',
    'rpc',
    'world',
  ])
  assert.equal(genesis, VARA_TESTNET, 'Expected a Vara testnet deployment')
  const endpoint = { environment: 'test', rpc, message, social: true }
  target(endpoint)
  for (const id of [registry, world, message, project]) {
    assert.match(id, /^0x[0-9a-f]{64}$/)
    assert(BigInt(id) > 0n)
  }
  assert.equal(new Set([world, registry, project, message]).size, 4)
  assert(Number.isSafeInteger(block) && block > 0 && Number.isSafeInteger(index) && index >= 0)
  const root = {
    address: registry,
    code: baseline.programs['world-registry'].code,
    origin: world,
    project,
  }
  const codes = [neighborhoodCode, baseline.programs.birth.code]
  return {
    endpoint,
    source: [
      'export const wildernessProgram = ' + JSON.stringify(world),
      'export const projectAccount = ' + JSON.stringify(project),
      'export const projectOrigin = ' + JSON.stringify({ block, index }) + ' as const',
      'export const deploymentVersion: number = ' + baseline.deployment,
      "export const registryPin: import('./worldRegistry.js').RegistryPin = " +
        JSON.stringify(root),
      'export const moduleCodes: readonly string[] = ' + JSON.stringify(codes),
      'export const worldOrigin = wildernessProgram',
      '',
    ].join('\n'),
  }
}

// A query-only or stalled RPC cannot drive the browser's finalized-block refresh.
// The SDK reports null on disconnection or when its progress watchdog expires.
export async function advancingHeads(watch, genesis) {
  let stop
  try {
    return await new Promise((resolve, reject) => {
      let first
      stop = watch((head) => {
        if (!head || head.genesisHash !== genesis) return reject(Error('FINALITY_UNAVAILABLE'))
        if (!first) first = head
        else if (head.finalizedHeight > first.finalizedHeight) {
          if (head.finalizedHash === first.finalizedHash) return reject(Error('FINALITY_HASH'))
          resolve([first.finalizedHeight, head.finalizedHeight])
        }
      })
    })
  } finally {
    stop?.()
  }
}

export async function verifyLiveGame() {
  verifyTarget()
  const c = await openGenesis(network.genesis, undefined, new WeakMap())
  try {
    const before = await c.finalizedHash()
    const heads = await advancingHeads(watchNetwork, network.genesis)
    const s = await c.snapshot()
    assert.notEqual(s.at, before, 'Game reader still returns the previous finalized block')
    assert(c.social && s.schema === baseline.schema && s.block > 0 && s.lifecycle?.phase === 0)
    await c.people(
      s,
      s.plots.map((p) => p.id),
    )
    await c.messages(s.at, s.centers[0])
    return { program: s.program, heads, block: s.block, at: s.at }
  } finally {
    c.close()
  }
}

if (import.meta.main) {
  assert.equal(process.env.MAW_DISPOSABLE, process.cwd())
  assert.equal(realpathSync('sdk'), resolve('sdk'))
  if (process.argv.length === 4 && process.argv[2] === '--pin') {
    const { endpoint, source } = pins(JSON.parse(readFileSync(process.argv[3], 'utf8')))
    writeFileSync(
      'sdk/gameEndpoint.ts',
      "export const gameEndpoint: {environment:'dev'|'test';rpc:string;social:boolean;message?:string}=" +
        JSON.stringify(endpoint) +
        '\n',
    )
    writeFileSync('sdk/genesisDeployment.ts', source)
  } else {
    assert.deepEqual(process.argv.slice(2), ['--verify'])
    assert(!network.local && network.genesis === VARA_TESTNET)
    const timeout = setTimeout(() => {
      console.error('Testnet RPC timed out')
      process.exit(1)
    }, 60000)
    try {
      console.log('Verified Vara testnet', await verifyLiveGame())
    } finally {
      clearTimeout(timeout)
    }
  }
}
