// Public courier for local DEV. The chain authenticates every signature.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { setTimeout as wait } from 'node:timers/promises'
import { u8aToHex } from '@polkadot/util'
import { requireSolo, legacyJournal } from './sdk-pins.mjs'
import { onDev, submit } from './chain.mjs'
import { payload, verifier40 as beacon } from './beacon.mjs'
import reviewed from './foundation-contracts-v42-positions.json' with { type: 'json' }

const hosts = ['api.drand.sh', 'api3.drand.sh']
const genesis = 1692803367000
const status = '(u32,u32,u32,u64,u128,Vec<(i32,i32)>,Option<(u32,Vec<(i32,i32)>,u128)>)'

export async function signature(pulse) {
  assert(Number.isSafeInteger(pulse) && pulse > 0 && pulse <= 0xffffffff)
  return Promise.any(
    hosts.map(async (host) => {
      const response = await fetch('https://' + host + '/v2/beacons/quicknet/rounds/' + pulse, {
        signal: AbortSignal.timeout(3500),
        redirect: 'error',
      })
      assert(response.ok)
      const data = await response.json()
      assert.equal(data.round, pulse)
      assert.match(data.signature, /^[0-9a-f]{96}$/)
      return '0x' + data.signature
    }),
  )
}

async function run(ctx) {
  // Genesis imports signature() while the release entry point is still awaiting deployment.
  const { reader, soloPath } = await import('./contract-release.mjs')
  const { api, ws, keyring } = ctx
  const { peers, pin } = legacyJournal(JSON.parse(readFileSync(soloPath, 'utf8')))
  assert.equal(pin.network, api.genesisHash.toHex())
  assert.equal((await api.rpc.chain.getBlockHash(1)).toHex(), pin.block)
  const world = peers[4]
  for (const [program, id] of [
    [world, reviewed[4].codeId],
    [beacon.address, beacon.codeId],
  ]) {
    const active = (await api.query.gearProgram.programStorage(program)).toJSON()?.active
    assert.equal(active?.codeId, id)
    assert.equal(active.state.initialized, null)
  }
  const { read, encode } = reader(ctx, peers, reviewed)
  const operator = keyring.addFromUri('//WorldDev//Quicknet//Solo')
  const owner = u8aToHex(operator.publicKey)
  // Never debit the deployer or players. Funding is a separate DEV-only operation.
  assert(
    (await api.query.system.account(owner)).data.free.toBigInt() >= 100000000000000n,
    'Fund DEV courier ' + owner,
  )
  const limit = api.consts.gearGas.blockGasLimit.toNumber()
  console.log('DEV relay', world)
  let head
  for (;;) {
    await wait(650)
    const hash = (await api.rpc.chain.getBlockHash()).toHex()
    if (hash === head) continue
    head = hash
    const query = (key, type, params = '') => read(4, 'Rounds.' + key, type, params, hash)
    const [h, round, end] = await query('Status', status, encode('u64', 0))
    if (!end || h < end + 2) continue
    const [, window] = await query('RoundTerms', '(u32,u32,Option<u32>)')
    if (h >= end + window) {
      const request =
        reviewed[4].headers['Rounds.Expire'] +
        encode('(u128,u32)', [String((1n << 96n) + BigInt(round)), round])
      await submit(api.tx.gear.sendMessage(world, request, 120000000000, 0, true), operator)
      console.log('Expiry requested', round)
      continue
    }
    const witness = await query(
      'Witness',
      'Option<(u64,u32,Option<[u8;48]>)>',
      encode('u32', round),
    )
    if (!witness || witness[2]) continue
    const [ms, pulse] = witness
    assert.equal(pulse, Math.ceil((ms - genesis) / 3000) + 3)
    try {
      const data = payload(api, world, round, pulse, await signature(pulse))
      const gas = await ws.send('gear_calculateGasForHandle', [
        owner,
        beacon.address,
        data,
        0,
        true,
      ])
      assert(gas.min_limit > 0 && gas.min_limit <= limit)
      const allocation = Math.min(limit, Math.ceil(gas.min_limit * 1.15))
      const tx = api.tx.gear.sendMessage(beacon.address, data, allocation, 0, true)
      console.log('Deliver', {
        h,
        end,
        round,
        ms,
        pulse,
        minimum: gas.min_limit,
        tx: tx.method.hash.toHex(),
      })
      await submit(tx, operator, (block) => console.log('Finalized transmission', round, block))
    } catch (error) {
      console.warn('Retry fixed pulse', pulse, error.message)
      head = undefined
    }
  }
}

if (import.meta.main) {
  requireSolo(process.argv.slice(2))
  await onDev(run)
}
