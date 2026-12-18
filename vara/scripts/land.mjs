import { snapshotType, configType } from '../dist/land.js'
import { randomBytes } from 'node:crypto'
import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
import { u8aToHex } from '@polkadot/util'
import { onDev, submit } from './chain.mjs'
import { landProgram, program } from '../dist/deployment.js'
import { landHeaders as calls } from '../dist/landHeaders.js'
import { query, purchasePayload, price, unit } from '../dist/registry.js'

await onDev(async ({ api, ws, alice, aurora, operator, keyring }) => {
  const buyers = [0, 1].map(() => keyring.addFromSeed(randomBytes(32)))
  const address = (pair) => u8aToHex(pair.publicKey)
  const head = async () => (await api.rpc.chain.getFinalizedHead()).toHex()
  const registry = { api, ws, owner: address(alice), program: landProgram }
  const read = async (pair, country = 0) =>
    query(
      registry,
      calls.Snapshot + '0' + country + address(pair).slice(2),
      await head(),
      snapshotType,
    )
  const [passport, w, h, , , , , genesis] = await query(
    registry,
    calls.Config,
    await head(),
    configType,
  )
  assert.equal(passport, program)
  const [round, deadline, , , known] = await read(alice)
  assert.equal(deadline, 0, 'Wait for the active round to settle first')
  const occupied = new Set([...genesis, ...known.map((p) => p[0])])
  const cells = Array.from({ length: w * h }, (_, i) => i)
    .filter(
      (i) =>
        !occupied.has(i) &&
        [i - w, i + w, ...(i % w ? [i - 1] : []), ...((i + 1) % w ? [i + 1] : [])].some((k) =>
          occupied.has(k),
        ),
    )
    .slice(0, 3)
  assert.equal(cells.length, 3)
  const payload = (country = 0) =>
    calls.Register +
    u8aToHex(api.createType('(u8,u32,Vec<u16>)', [country, round, cells]).toU8a()).slice(2)
  const request = (country = 0) =>
    api.tx.gear.sendMessage(
      landProgram,
      payload(country),
      48_000_000_000,
      price * cells.length,
      true,
    )
  const funds = async () => {
    const view = await api.at(await head())
    return Promise.all(
      [aurora, operator, ...buyers].map(async (p) =>
        (await view.query.system.account(p.address)).data.free.toBigInt(),
      ),
    )
  }
  await submit(
    api.tx.utility.batchAll(
      buyers.map((p) => api.tx.balances.transferKeepAlive(p.address, 80n * unit)),
    ),
    alice,
  )
  console.log('Testing round', round, cells)
  const country = 0
  const mint = () =>
    api.tx.gear.sendMessage(
      program,
      purchasePayload(country, { name: 'Surveyor', avatar: 1, bio: '' }),
      5000000000,
      price,
      true,
    )
  await Promise.all(buyers.map((p) => submit(mint(), p)))
  const before = await funds()
  await submit(request(1), buyers[0])
  assert.deepEqual((await read(buyers[0], 1))[5], [])
  const initial = await funds()
  assert(before[2] - initial[2] < unit * 3n, 'foreign request must refund')
  console.log(
    'Foreign passport rejected',
    await ws.send('gear_calculateGasForHandle', [
      address(buyers[0]),
      landProgram,
      payload(),
      price * cells.length,
      true,
    ]),
  )
  await Promise.all(buyers.map((p) => submit(request(), p)))
  for (const p of buyers) {
    const state = await read(p)
    console.log('Registration', state[0], state[1], state[5], state[7])
    assert.deepEqual(state[5], cells)
  }
  let result
  for (let n = 0; n < 40; n++) {
    await wait(3000)
    result = await read(buyers[0])
    if (result[0] > round) break
  }
  assert.equal(result[0], round + 1)
  const plots = result[4].filter((p) => p[6] === round)
  assert.deepEqual(
    plots.map((p) => p[0]),
    cells,
  )
  const final = await funds()
  let revenue = 0n
  for (const [i, p] of buyers.entries()) {
    const receipt = (await read(p))[6]
    assert.equal(receipt[0], round)
    const cost = plots.reduce(
      (sum, plot) => (plot[1] === address(p) ? sum + (plot[2] ? 10n : 2n) * unit : sum),
      0n,
    )
    assert.equal(BigInt(receipt[2]), cost)
    const fee = initial[i + 2] - final[i + 2] - cost
    assert(fee >= 0n && fee < 5n * unit, 'Expected refund of all unearned charges')
    revenue += cost
  }
  assert.equal(final[0] - initial[0], (revenue * 4n) / 5n)
  assert.equal(final[1] - initial[1], revenue / 5n)
  console.log(
    'Settled once, ownership and refunds verified',
    plots.map((p) => p.slice(2, 6)),
  )
})
