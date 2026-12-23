// Exercise cross-program reads against existing land without touching the player's inventory.
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { blake2AsHex } from '@polkadot/util-crypto'
import { u8aToHex } from '@polkadot/util'
import { onDev, submit } from './chain.mjs'
import { landProgram, gatherProgram } from '../dist/deployment.js'
import { landHeaders } from '../dist/landHeaders.js'
import { gatherHeaders } from '../dist/gatherHeaders.js'
import { query } from '../dist/registry.js'
import { snapshotType } from '../dist/land.js'
import { stockType } from '../dist/gather.js'

await onDev(async ({ api, ws, alice }) => {
  const owner = u8aToHex(alice.publicKey)
  const read = async (program, call, type, country = 0) =>
    query(
      { api, ws, program, owner },
      call + '0' + country + owner.slice(2),
      (await api.rpc.chain.getFinalizedHead()).toHex(),
      type,
    )
  const plots = (await read(landProgram, landHeaders.Snapshot, snapshotType))[4]
  const plot = plots.find((p) => !p[2] && (p[4] || p[5]))
  assert(plot, 'Reveal a public plot with resources in Aurora first')
  const code = blake2AsHex(
    readFileSync('contracts/legacy/gather/target/wasm32v1-none/release/world_gather.wasm'),
  )
  const events = await submit(
    api.tx.gear.createProgram(
      code,
      u8aToHex(randomBytes(32)),
      gatherHeaders.New + landProgram.slice(2),
      50_000_000_000,
      0,
      true,
    ),
    alice,
  )
  const program = events.find((e) => e.method === 'MessageQueued').data[2].toHex()
  assert.notEqual(program, gatherProgram)
  const stock = (country = 0) => read(program, gatherHeaders.Stock, stockType, country)
  assert.equal((await stock())[0], landProgram)
  const kind = plot[4] ? 0 : 1
  const amount = Math.min(10, plot[4 + kind])
  const request = [plot[0], 0, kind, amount]
  const payload =
    gatherHeaders.Act +
    u8aToHex(api.createType('(u8,u16,u32,u8,u8)', [0, ...request]).toU8a()).slice(2)
  const act = () =>
    submit(api.tx.gear.sendMessage(program, payload, 18_000_000_000, 0, true), alice)
  await act()
  const result = await stock()
  console.log('Isolated DEV ledger', program, result)
  assert.deepEqual(result[3], request)
  assert.equal(result[1][kind], amount)
  assert.equal(result[2][0][2][kind], amount)
  await act()
  assert.deepEqual(await stock(), result)
  assert.deepEqual((await stock(1))[1], [0, 0])
  console.log('Gathered once, replay rejected, countries isolated')
})
