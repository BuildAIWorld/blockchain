import { setTimeout as wait } from 'node:timers/promises'
import assert from 'node:assert/strict'
import { u8aToHex, hexToU8a } from '@polkadot/util'
import { blake2AsHex } from '@polkadot/util-crypto'
import { query, unit } from '../dist/registry.js'
import {
  openFoundation,
  accountsAt,
  residentAt,
  conditionsAt,
  councilAt,
  motionAt,
} from '../dist/index.js'
import { specType } from '../dist/foundation.js'
import { record } from './measure.mjs'

export async function succession(ctx, s, programs) {
  const { api, alice, solara, operator, ws } = ctx
  const { owner, address, salt, call, encode, batch, costs, at, read } = s
  const wallets = [solara, operator]
  const id = (p) => u8aToHex(p.publicKey)
  const now = async () => Number((await api.query.gear.blockNumber()).toString())
  const until = async (h) => {
    const limit = Date.now() + Math.max(1, h - (await now())) * 3500 + 60000
    while ((await now()) < h) {
      assert(Date.now() < limit, 'DEV not producing blocks')
      await wait(1500)
    }
  }
  const group = (who, label, ...xs) => costs.execute(api.tx.utility.batchAll(xs), who, label)
  const old = address(9)
  const one = encode('u64', 1)
  const zero = '0x' + '00'.repeat(32)
  const client = await openFoundation(
    { api, ws, owner },
    { registry: address(0), world: u8aToHex(salt) },
  )
  const snapshot = await client.snapshot()
  const c = (
    await snapshot.read(4, 'GeographyView.Territory', '(u32,u64,u32,u64,u64,Vec<u64>)')
  )[5][0]
  const [person, conditions, books, council, decision] = await Promise.all([
    residentAt(snapshot, 1),
    conditionsAt(snapshot, c),
    accountsAt(snapshot),
    councilAt(snapshot),
    motionAt(snapshot, 2),
  ])
  assert.equal(person.controller[0], owner)
  assert(conditions.local)
  assert.equal(council.registration[0][0], decision.digest)
  assert.equal(council.registration[0][2], 2)
  record({ kind: 'sdk', at: snapshot.at, c, books, conditions, person, council })
  const source = await read(9, 'Production.Source', 'Option<(u64,u32,u32,u32)>', one, 3)
  const collect = async () => {
    let elapsed = (await now()) - source[1]
    if (elapsed % 10 >= 5) await until(source[1] + elapsed + 10 - (elapsed % 10))
    elapsed = (await now()) - source[1]
    return one + one + encode('u32', Math.floor(elapsed / 10))
  }
  await batch(
    'prepare-voters',
    ...wallets.map((pair) => api.tx.balances.transferKeepAlive(pair.publicKey, 500n * unit)),
    call(9, 'Production.Collect', await collect(), 0, 55000000000),
  )
  assert.equal(BigInt(await read(9, 'Production.Balance', 'u128', one, 3)), 1n)
  for (const [i, pair] of wallets.entries()) {
    const token = i + 2
    await group(
      pair,
      'enlist-' + token,
      call(8, 'Stake.Lock', '', unit),
      call(
        3,
        'Birth.Apply',
        encode('(u128,u64,Text,u32,u8,u32,u32,(u32,u32),Option<(u32,H256)>)', [
          1,
          c + 1,
          'Member' + token,
          24,
          0,
          1,
          (await now()) + 90,
          [0, 1],
          null,
        ]),
        unit,
        110000000000,
      ),
    )
    assert.equal(await read(3, 'Residents.TokenOf', 'u64', id(pair).slice(2), 2), token)
    await group(
      pair,
      'enroll-' + token,
      call(7, 'Governance.EnrollVoter', encode('u64', token) + one, 0, 50000000000),
    )
  }
  const vote = (token, stage, round, digest = zero) =>
    call(
      7,
      'Governance.Vote',
      encode('(u8,u32,H256,u64,u64)', [stage, round, digest, token, 1]),
      0,
      40000000000,
    )
  const office = async () => councilAt(await client.snapshot())
  await until((await now()) + 6)
  for (const stage of [1, 2]) {
    const h = await now()
    if (h % 60 > 44) await until(h + 61 - (h % 60))
    const round = Math.floor((await now()) / 60)
    await group(solara, 'first-vote', vote(2, stage, round), vote(2, stage, round))
    assert.equal((await office()).mandate[5], stage)
    await group(operator, 'second-vote', vote(3, stage, round))
    const votes = await read(
      7,
      'Governance.Ballots',
      'Vec<(u64,H256,u64,u32)>',
      encode('(u8,u32)', [stage, round]),
      2,
    )
    assert.deepEqual(
      votes.map((v) => v[0]),
      [2, 3],
    )
    assert.equal((await office()).mandate[5], stage + 1)
    record({ kind: 'election', stage, round, votes })
  }
  const propose = call(7, 'Governance.Propose', encode('(u8,H256,u64)', [3, decision.motion[1], 0]))
  await batch('replacement', propose)
  const [seq, digest] = (await office()).latest
  assert.equal(seq, 3)
  const raw = digest.slice(2)
  const nonce = blake2AsHex(
    Buffer.concat([Buffer.from('MAW/Production/v1'), hexToU8a(old), hexToU8a(digest)]),
  )
  const { codeId, headers } = programs.get(9)
  const next = blake2AsHex(
    Buffer.concat([Buffer.from('program_from_user'), hexToU8a(codeId), hexToU8a(nonce)]),
  )
  await batch(
    'prepare-successor',
    api.tx.gear.createProgram(
      codeId,
      nonce,
      headers['Program.New'] + encode(specType, s.spec),
      50000000000,
      0,
      true,
    ),
    call(7, 'Governance.Approve', raw + '01'),
  )
  const nextRead = async (key, args, type, route) =>
    query({ api, ws, owner, program: next }, headers[key] + args, await at(), type, 0, route)
  const stateType =
    '(H256,bool,Option<(H256,H256,u32,u32)>,Option<(H256,H256)>,Option<(H256,H256,H256,u32)>)'
  const standby = () => nextRead('Succession.State', '', stateType, 4)
  assert.equal((await standby())[1], false)
  for (const [i, pair] of wallets.entries())
    await group(pair, 'resident-consent', vote(i + 2, 3, 0, digest))
  const { motion } = await motionAt(await client.snapshot(), 3)
  assert.equal(motion[8].length, 2)
  assert(motion[5] > 0)
  await until(motion[5])
  await batch('plan', call(7, 'Governance.Execute', raw, 0, 80000000000))
  const plan = (await office()).registration[2]
  assert.deepEqual(plan.slice(0, 2), [digest, next])
  await until(plan[2])
  await batch('seal', call(9, 'Succession.Seal', raw, 0, 115000000000))
  const predecessor = await read(9, 'Succession.State', stateType, '', 4)
  const successor = await standby()
  const writer = await read(
    7,
    'Governance.Writer',
    'Option<(H256,u32,Option<(H256,H256,H256,u32)>)>',
    '',
    2,
  )
  record({ kind: 'succession', writer, predecessor, successor })
  assert.deepEqual(writer, [next, 2, predecessor[4]])
  assert.equal(predecessor[1], false)
  assert.equal(successor[1], true)
  const balance = async () => BigInt(await nextRead('Production.Balance', one, 'u128', 3))
  assert.equal(await balance(), 1n)
  const params = await collect()
  await batch(
    'one-writer',
    call(9, 'Production.Collect', params, 0, 50000000000),
    api.tx.gear.sendMessage(next, headers['Production.Collect'] + params, 50000000000, 0, true),
  )
  assert.equal(BigInt(await read(9, 'Production.Balance', 'u128', one, 3)), 1n)
  assert.equal(await balance(), 2n)
  const position = async () => read(8, 'Stake.Position', 'Option<(u32,u32)>', owner.slice(2), 2)
  const end = (await position())[1]
  await until(end)
  const events = await group(
    alice,
    'bond-return',
    call(8, 'Stake.Withdraw'),
    call(8, 'Stake.Withdraw'),
  )
  assert.equal(await position(), null)
  record({ kind: 'maturity', end, height: await now(), events: events.map((e) => e.method) })
}
