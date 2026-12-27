// Local persistent candidate only. The journal contains no signer material.
// A stopped run resumes the same commitment, never a mixture of generations.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { u8aToHex } from '@polkadot/util'
import { blake2AsHex } from '@polkadot/util-crypto'
import { openFoundation, conditionsAt, councilAt, accountsAt, VARA_LOCAL } from '../dist/index.js'
import { runWithNetwork } from '../node/runtime.mjs'
import { onDev } from './chain.mjs'
import { buildPrograms } from './foundation-build.mjs'
import { checkMetadata } from './foundation-abi.mjs'
import { deploy, gamePrograms } from './foundation-deploy.mjs'
import reviewed from './foundation-contracts-v32.json' with { type: 'json' }
import { deployedCode } from '../dist/foundationHeaders.js'
import { gameClient } from '../dist/foundationGame.js'
import { setup, verify, save, members } from './project-control.mjs'

async function create(ctx, programs, isolated = false) {
  // This older browser workflow calls the SDK immediately after deployment.
  assert.equal(
    JSON.stringify(deployedCode),
    JSON.stringify(reviewed),
    'Update the SDK before deploying browser clients',
  )
  const { api, alice, operator, solara, ws } = ctx
  const id = (p) => u8aToHex(p.publicKey)
  const owner = id(alice)
  const first = (await api.rpc.chain.getBlockHash(1)).toHex()
  assert(!/^0x0+$/.test(first))
  const charter = isolated ? [owner, [id(operator), id(solara)]] : null
  const { control } = await setup(ctx, isolated ? 'test' : 'project')
  const { pure, finance, veto } = await verify(ctx, control)
  const release = blake2AsHex(JSON.stringify([...programs.values()].map((p) => p.codeId)))
  const path = resolve('.local', 'foundation-' + first + '-' + release + '.json')
  const identity = { chain: VARA_LOCAL, first, release, project: pure, charter }
  let journal
  if (!isolated && existsSync(path)) {
    journal = JSON.parse(readFileSync(path, 'utf8'))
    assert.deepEqual(journal.identity, identity)
    assert(/^0x[0-9a-f]{64}$/.test(journal.nonce))
  } else {
    journal = { identity, nonce: u8aToHex(randomBytes(32)) }
    if (!isolated) save(path, journal)
  }
  if (!journal.pin) {
    const session = await deploy(ctx, programs, {
      charter,
      [isolated ? 'rehearsal' : 'persistent']: { nonce: journal.nonce, project: pure },
    })
    journal.pin = { registry: session.address(0), world: u8aToHex(session.salt) }
  }
  const client = await openFoundation({ api, ws, owner }, journal.pin)
  assert.equal(client.project, pure)
  assert.deepEqual(client.charter, charter)
  const snapshot = await client.snapshot()
  const [territory, mandate, books] = await Promise.all([
    snapshot.read(4, 'GeographyView.Territory', '(u32,u64,u32,u64,u64,Vec<u64>)'),
    councilAt(snapshot),
    accountsAt(snapshot),
  ])
  if (charter) assert.equal(mandate.mandate[0], owner)
  else assert.equal(mandate, null)
  const weather = await conditionsAt(snapshot, territory[5][0])
  assert(weather.local && !weather.deliveryPending)
  const totals = await snapshot.read(5, 'Estate.Totals', '(u64,u64,u64,[u64;2])')
  assert(totals[0] >= 108)
  const [spec] = await snapshot.read(
    0,
    'Directory.Descriptor',
    '((H256,H256,[H256;11],H256,Option<(H256,[H256;2])>,H256,H128,H128,(u32,u32,u32,u32,u32,u128,u32,u32,u32,u32)),H256,[H256;11],u16,u16,(u32,u64))',
  )
  assert.equal(spec[1], journal.nonce)
  const manifest = {
    ...journal,
    stage: 'candidate',
    at: snapshot.at,
    start: client.start,
    timestamp: client.timestamp,
    abi: spec[5],
    treasury: {
      creator: control.creator,
      block: control.block,
      index: control.index,
      finance,
      veto,
    },
    programs: [...programs.values()].map(({ pkg, role, codeId, headers }) => ({
      role,
      pkg,
      address: client.peers[role],
      codeId,
      generation: 1,
      services: [
        ...new Set(
          Object.keys(headers)
            .map((k) => k.split('.')[0])
            .filter((k) => k !== 'Program'),
        ),
      ],
    })),
  }
  const game = gameClient(client, { api, ws, owner }, undefined, new WeakMap())
  const current = await game.snapshot()
  assert.equal(current.plots.length, totals[0])
  const center = current.centers[0]
  const air = await game.conditions(current.at, center)
  assert.equal(air.sky.height, current.block)
  const visible = await game.people(current, [center])
  const lines = await game.messages(current.at, center)
  assert(visible.length <= current.population && lines.length <= 8)
  const pin = {
    network: VARA_LOCAL,
    block: first,
    abi: 29,
    deployment: 29,
    root: {
      address: client.registry,
      code: programs.get(0).codeId,
      origin: client.world,
      project: pure,
    },
    codes: manifest.programs.map((p) => p.codeId),
    birth: client.peers[3],
  }
  if (isolated) {
    const groups = ['finance', 'veto'].flatMap((role) =>
      [0, 1].map((offset) => members(ctx.keyring, role, control[role] + offset).map(id)),
    )
    pin.root.charter = {
      founder: owner,
      committee: charter[1],
      bond: [client.peers[8], programs.get(8).codeId],
    }
    pin.control = { pure, creator: control.creator, block: control.block, index: control.index }
    pin.manifest = blake2AsHex('M004/Workshop/1')
    pin.workshopCode = programs.get(9).codeId
    pin.groups = groups
    return { client, pin }
  }
  save(path, manifest)
  save(resolve('dist/foundation.world.json'), { ...journal.pin, first, game: pin })
  save(resolve('dist/foundation.council.json'), [])
  console.log(
    'Verified browser map',
    current.block,
    current.plots.length,
    visible.length,
    lines.length,
  )
  console.log('Verified DEV candidate', path, JSON.stringify(manifest))
  console.log('Reconciled', books.ledgers.length, 'ledgers and', totals[0], 'parcels')
}
export const isolatedWorld = (ctx, programs) => create(ctx, programs, true)
if (import.meta.main) {
  assert.equal(process.env.VARA_NETWORK ?? 'dev', 'dev')
  if (process.argv.length === 2) {
    await runWithNetwork('candidate', [], {
      candidate: [process.execPath, 'scripts/foundation-dev.mjs', '--local'],
    })
  } else {
    assert.deepEqual(process.argv.slice(2), ['--local'])
    const programs = buildPrograms()
    checkMetadata(programs)
    const selected = gamePrograms(programs)
    await onDev((ctx) => create(ctx, selected))
  }
}
