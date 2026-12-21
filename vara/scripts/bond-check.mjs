// Optional slow path, only called for freshly created DEV instances.
// Query native free balances at finality so "sent" is not treated as received.
import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
import { u8aToHex } from '@polkadot/util'
import { query, unit } from '../dist/registry.js'
import { bondHeaders } from '../dist/bondHeaders.js'
import { submit } from './chain.mjs'

export async function verifyWithdrawal({ api, ws, alice, aurora }, bond) {
  const pairs = [alice, aurora]
  const final = async () => (await api.rpc.chain.getFinalizedHead()).toHex()
  const who = (pair) => u8aToHex(pair.publicKey)
  const position = (pair, at) =>
    query(
      { api, ws, program: bond, owner: who(pair) },
      bondHeaders.Position + who(pair).slice(2),
      at,
      'Option<(u32,u32)>',
    )
  const start = await final()
  const locks = await Promise.all(pairs.map((p) => position(p, start)))
  assert.ok(locks.every((lock) => lock && lock[1] - lock[0] === 300))
  const end = Math.max(...locks.map((lock) => lock[1]))
  const begin = (await api.query.gear.blockNumber()).toNumber()
  if (begin < end)
    console.log(
      'DEV · awaiting stake maturity',
      end - begin,
      'blocks, approximately',
      3 * (end - begin),
      'seconds',
    )
  for (let i = 0; i < 1300 && (await api.query.gear.blockNumber()).toNumber() < end; i++)
    await wait(1000)
  assert.ok((await api.query.gear.blockNumber()).toNumber() >= end)
  const balances = async (at) => {
    const view = await api.at(at)
    return Promise.all(
      [bond, ...pairs.map(who)].map(async (id) =>
        (await view.query.system.account(id)).data.free.toBigInt(),
      ),
    )
  }
  const before = await balances(await final())
  const withdraw = () =>
    api.tx.gear.sendMessage(bond, bondHeaders.Withdraw, 10_000_000_000, 0, true)
  for (const pair of pairs) await submit(api.tx.utility.batchAll([withdraw(), withdraw()]), pair)
  const at = await final()
  const after = await balances(at)
  assert.equal(before[0] - after[0], 2n * unit)
  for (const [i, pair] of pairs.entries()) {
    assert.equal(await position(pair, at), null)
    assert.ok(after[i + 1] > before[i + 1])
  }
  console.log(
    'PASS two matured stakes, two original payers credited, duplicated withdrawals ignored',
  )
}
