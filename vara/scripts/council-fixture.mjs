// Explicit DEV rehearsal. No wallet seed, recipient or endpoint supplied by callers.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import { Keyring } from '@polkadot/api'
import { blake2AsHex } from '@polkadot/util-crypto'
import { u8aToHex } from '@polkadot/util'
import { birthHeaders } from '../dist/birthHeaders.js'
import { workshopHeaders } from '../dist/workshopHeaders.js'
import { emptyAddress } from '../dist/lifecycle.js'
import { connectCouncil, councilRead } from '../dist/councilRead.js'
import { encode, workshop } from '../dist/councilGovernance.js'
import { worldId } from '../dist/worldGrid.js'
import { unit } from '../dist/registry.js'
import { submit } from './chain.mjs'
import { fund } from './project-control.mjs'
import { travelCalls } from './travel-check.mjs'
import { manifestPath } from './council-node.mjs'

const pin = JSON.parse(readFileSync(manifestPath, 'utf8'))
const reg = await connectCouncil(pin)
const { api } = reg
try {
  const client = councilRead(reg, pin)
  let s = await client.snapshot()
  const keyring = new Keyring({ type: 'sr25519' })
  const [alice, bob, charlie, dave, eve, ferdie, george] = [
    'Alice',
    'Bob',
    'Charlie',
    'Dave',
    'Eve',
    'Ferdie',
    'George',
  ].map((name) => keyring.addFromUri('//' + name))
  const key = (p) => u8aToHex(p.publicKey)
  assert.equal(key(alice), pin.control.creator)
  const groups = [
    [alice, bob, charlie],
    [alice, bob, dave],
    [eve, ferdie, george],
  ]
  const args = (type, value) => encode(reg, type, value)
  const { address, salt } = workshop(pin)
  if ((await api.query.gearProgram.programStorage(address)).isNone) {
    const code = readFileSync('contracts/workshop/target/wasm32v1-none/release/world_workshop.wasm')
    assert.equal(blake2AsHex(code), pin.workshopCode)
    const init =
      workshopHeaders.New +
      pin.root.address.slice(2) +
      reg.program.slice(2) +
      args('u64', 1) +
      emptyAddress.slice(2)
    await submit(api.tx.gear.uploadProgram(u8aToHex(code), salt, init, 50000000000, 0, true), alice)
  }
  for (const group of groups) await fund({ api, alice }, [group])
  pin.groups = groups.map((group) => group.map(key))
  writeFileSync(manifestPath, JSON.stringify(pin, null, 2) + '\n')
  console.log('DEV test groups funded and workshop deployed', address)
  if (!process.argv.includes('--survey')) process.exitCode = 0
  else {
    const site = worldId(s.origins[0].x, s.origins[0].z) + 1
    const scope = args('(u32,u32)', [0, 1])
    if (!s.population) {
      const payload =
        birthHeaders.Born +
        args('(u128,u64,Text,u32,u8,u32,u32)', [1, site, 'Survey', 24, 0, 1, s.gear + 120]) +
        scope
      await submit(api.tx.gear.sendMessage(pin.birth, payload, 65000000000, unit, true), alice)
      s = await client.snapshot()
    }
    assert.equal(s.population, 1)
    if (s.round === 1 && !s.deadline) {
      const travel = travelCalls({
        reg,
        head: async () => s.hash,
        encode: args,
        scope,
        expiry: async () => s.gear + 120,
      })
      await submit(travel.tx(await travel.build(2, 1, 0, [site], [site + 1, site + 2])), alice)
    }
    for (let i = 0; i < 30 && s.round === 1; i++) {
      await sleep(2000)
      s = await client.snapshot()
    }
    const land = await client.land(s.hash, s.origins[0], 1)
    assert.equal(land.round.entrants[0].nonce, '2')
    const order = await client.order(s.hash, key(alice), '2')
    assert.equal(order.state, 2)
    console.log('PASS resident, closed round, funds', s.hash, s.population, s.count, s.funds, order)
  }
} finally {
  await api.disconnect()
}
