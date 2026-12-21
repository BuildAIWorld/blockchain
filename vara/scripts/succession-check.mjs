import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
import { u8aToHex } from '@polkadot/util'
import { blake2AsU8a } from '@polkadot/util-crypto'
import { officeHeaders as offices } from '../dist/worldRegistryHeaders.js'
import { bondHeaders as b } from '../dist/bondHeaders.js'
import {
  productionHeaders as prod,
  successionHeaders as s,
  workshopHeaders as craft,
} from '../dist/workshopHeaders.js'
import { encodeRoute } from '@myaiworld/protocol'
import {
  tradeHeaders as trade,
  mobilityHeaders as m,
  explorationHeaders as e,
  genesisHeaders as h,
} from '../dist/genesisHeaders.js'
import { unit } from '../dist/registry.js'

export async function check({ governance: g, order, reserve, audit, make }) {
  const {
    api,
    alice,
    aurora,
    operator,
    solara,
    world,
    shop,
    program,
    key,
    code,
    encode,
    call,
    group,
    get,
    issuer,
    emptyAddress,
    address,
    bond,
    tx,
    read,
    approve,
    execute,
    propose,
    mandate,
    motion,
    height,
    until,
    addr,
  } = g
  const state = (address) =>
    get(
      address,
      s.State,
      '(H256,bool,Option<(H256,H256,u32,u32)>,Option<(H256,H256)>,Option<(H256,H256,H256,u32)>)',
      3,
    )
  const balance = async (address) => BigInt(await get(address, prod.Balance + key, 'u128', 2))
  const history = (address) => get(address, s.History + key, 'Vec<u32>', 3)
  const source = (address) => get(address, prod.Source + key, 'Option<(u64,u32,u32,u32)>', 2)
  const writer = () => read('Writer', 'Option<(H256,u32,Option<(H256,H256,H256,u32)>)>')
  const vote = (token, stage, round, digest = emptyAddress) =>
    tx('Vote', '(u8,u32,H256,u64,u64)', [stage, round, digest, token, 1])
  const ballot = (stage, round) =>
    read('Ballots', 'Vec<(u64,H256,u64,u32)>', encode('(u8,u32)', [stage, round]))
  const elect = async (stage) => {
    const now = await height()
    if (now % 60 > 48) await until(now + 61 - (now % 60))
    const round = Math.floor((await height()) / 60)
    await Promise.all([
      group(alice, vote(1, stage, round), vote(1, stage, round)),
      group(aurora, vote(2, stage, round)),
    ])
    assert.equal((await ballot(stage, round)).length, 2)
    assert.equal((await mandate())[5], stage + 1)
  }
  const payers = [alice, aurora]
  const each = (fn) => Promise.all(payers.map((pair, i) => fn(pair, i + 1)))
  const position = (pair) => get(bond, b.Position + addr(pair).slice(2), 'Option<(u32,u32)>', 1)
  // Cross-program boundary: create a real paid journey and discovery in the
  // permanent ledger. The production writer must never copy or rewrite them.
  const positionOf = (at) =>
    get(program, m.Position + key, 'Option<(u64,u64,u32,Option<(H256,u128)>)>', 7, at)
  const [site] = await positionOf()
  const journey = encodeRoute([site, site - 1, site])
  const path = [journey.steps, Array.from(journey.packed)]
  const [, fare] = await get(
    program,
    m.QuoteRoute + encode('(u64,(u16,Vec<u8>))', [site, path]),
    'Option<(u64,u128)>',
    7,
  )
  const request = encode('(H256,u128)', [addr(alice), 44])
  const payload =
    e.MoveAndRegister +
    encode('(u128,u64,(u64,u64),(u16,Vec<u8>),(u32,Vec<u64>),(u64,u32,u16,u8,u32),(u32,u32))', [
      44,
      1,
      [site, 0],
      path,
      [1, [site + 1]],
      [1, 1, 1, 1, (await height()) + 80],
      [0, 1],
    ])
  await group(alice, call(program, payload, BigInt(fare) + unit / 100n, 60000000000))
  const checkpoint = async () => {
    const at = await g.head()
    return Promise.all([
      positionOf(at),
      get(
        program,
        m.Journey + key + key,
        'Option<((H256,u128),H256,u32,(u64,u64),u64,(u16,Vec<u8>),(u64,u32,u16,u8,u32),u128,u32)>',
        7,
        at,
      ),
      get(
        program,
        e.Exploration + request,
        'Option<(u64,u64,u64,u64,Option<u64>,u32,u8,u128,u128,Vec<(u64,u8,u128)>)>',
        8,
        at,
      ),
      get(
        program,
        h.OrderTerms + request,
        'Option<(u32,u32,u64,u128,Vec<u64>,u32,u32,H256,u8)>',
        1,
        at,
      ),
      get(program, m.TravelTotals, '(u128,u128)', 7, at),
      get(program, h.Money, '(u128,u128,u128,u128,u128,u128,u128)', 1, at),
    ])
  }
  const stale = await propose(operator, 1)
  const pass = () => tx('TransferReview', '(H256,u32)', [addr(solara), 1])
  await group(operator, approve(stale, 3), pass())
  assert.deepEqual((await mandate()).slice(3, 6), [addr(operator), 1, 1])
  const office = await get(
    world,
    offices.Current + encode('u8', 1),
    'Option<(H256,u32,Option<u64>,u64)>',
    7,
  )
  const change = await get(
    world,
    offices.Change + encode('u64', office[2]),
    'Option<(u8,H256,H256,u32,bool,u32,u32,u8,u32)>',
    7,
  )
  assert.equal(change[2], addr(solara))
  await until(change[5])
  await group(alice, call(world, offices.Finish + encode('(u8,u64,bool)', [1, office[2], false])))
  assert.deepEqual((await mandate()).slice(3, 6), [addr(solara), 2, 1])
  await group(operator, execute(stale), pass())
  assert.equal((await motion(stale))[9], 0)
  console.log(
    'PASS third-party relay changes reviewer without nominee signature and invalidates old approvals',
  )
  await each((pair) => group(pair, call(bond, b.Lock, unit)))
  await each((pair, token) =>
    group(pair, tx('EnrollVoter', '(u64,u64)', [token, 1]), call(bond, b.Withdraw)),
  )
  const voters = await each(async (pair, token) => {
    const v = await read('Voter', 'Option<(H256,u64,u32,u32)>', encode('u64', token))
    assert.equal(v?.[0], addr(pair))
    assert.equal(v[3], (await position(pair))[1])
    return v
  })
  await until(Math.max(...voters.map((v) => v[2])) + 6)
  await elect(1)
  const revoke = await propose(solara, 2)
  await group(operator, approve(revoke, 2))
  assert.deepEqual((await motion(revoke))[7], [])
  await each((pair) => group(pair, approve(revoke, 2)))
  assert.equal((await motion(revoke))[7].length, 2)
  await group(alice, await reserve(1))
  await until((await motion(revoke))[5])
  await group(operator, execute(revoke))
  assert.ok((await issuer())[4] > 0)
  assert.deepEqual(await audit(), [0, 2, 2])
  await group(alice, make(2))
  assert.equal((await order(2))[5], 1)
  await elect(2)
  assert.deepEqual((await mandate()).slice(3, 6), [addr(solara), 2, 3])
  console.log('PASS bonded resident elections, committee revocation, G3 without founder permission')
  async function plan() {
    const digest = await propose(solara, 3)
    const salt = blake2AsU8a(
      Buffer.concat([
        Buffer.from('MAW/Production/v1'),
        Buffer.from(shop.slice(2) + digest.slice(2), 'hex'),
      ]),
    )
    const next = address(code, salt)
    await group(
      alice,
      api.tx.gear.uploadProgram(
        u8aToHex(code),
        u8aToHex(salt),
        craft.New + world.slice(2) + program.slice(2) + key + shop.slice(2),
        50000000000,
        0,
        true,
      ),
      vote(1, 3, 0, digest),
    )
    await Promise.all([group(aurora, vote(2, 3, 0, digest)), group(solara, approve(digest, 1))])
    const m = await motion(digest)
    assert.equal(m[8].length, 2)
    assert.equal(m[6], addr(solara))
    assert.ok(m[5] > 0)
    await until(m[5])
    await group(operator, execute(digest))
    const transfer = await read('Transition', 'Option<(H256,H256,u32,u32)>')
    assert.deepEqual(transfer.slice(0, 2), [digest, next])
    assert.deepEqual((await state(shop))[2], transfer)
    assert.equal((await state(next))[1], false)
    await until(transfer[2] + 3)
    return { digest, next, end: transfer[3] }
  }
  const seal = (digest) => call(shop, s.Seal + digest.slice(2), 0n, 95000000000)
  const relay = () => call(shop, s.Relay, 0n, 45000000000)
  const original = await checkpoint()
  assert.equal(original[0][1], 1)
  assert.ok(original[1] && original[2])
  assert.deepEqual(original[3][4], [site + 1])
  assert.equal(BigInt(original[4][0]), BigInt(fare))
  const failed = await plan()
  await group(alice, seal(failed.digest))
  assert.equal((await state(shop))[4], null)
  await until(failed.end)
  await group(alice, relay())
  assert.equal((await state(shop))[1], true)
  assert.equal(await read('Transition', 'Option<(H256,H256,u32,u32)>'), null)
  await group(aurora, call(program, trade.Release + encode('u64', 2)))
  assert.deepEqual(await audit(), [2, 0, 2])
  console.log(
    'PASS held order blocks seal, deadline cancellation restores old writer and public release',
  )
  const { digest, next } = await plan()
  // Users cannot impersonate either program even with the real decision ID.
  await group(
    operator,
    tx('RecordSeal', '(H256,H256,H256,u32)', [digest, next, digest, await height()]),
    call(next, s.Activate + encode('(H256,H256,H256,u32)', [digest, shop, digest, await height()])),
  )
  assert.equal((await state(next))[1], false)
  assert.equal((await writer())[1], 1)
  const oldHistory = await history(shop)
  assert.equal(oldHistory.length, 1)
  await group(alice, seal(digest))
  console.log('DEV · predecessor / successor', shop, next)
  await group(alice, relay(), seal(digest))
  assert.equal((await state(shop))[1], false)
  assert.equal((await state(next))[1], true)
  assert.deepEqual((await writer()).slice(0, 2), [next, 2])
  assert.deepEqual(await source(next), await source(shop))
  assert.deepEqual(await history(next), oldHistory)
  assert.equal(await balance(next), 1n)
  const [, start] = await source(next)
  for (let i = 0; i < 50; i++) {
    const elapsed = (await height()) - start
    if (elapsed % 10 < 5) {
      const claim = (to, period) =>
        call(to, prod.Collect + encode('(u64,u64,u32)', [1, 1, period]), 0n, 55000000000)
      const p = Math.floor(elapsed / 10)
      await group(alice, claim(shop, p), claim(next, p), claim(next, p))
      assert.deepEqual(await history(next), [...oldHistory, p])
      break
    }
    await wait(1000)
  }
  assert.equal(await balance(next), 2n)
  assert.equal(await balance(shop), 1n)
  assert.deepEqual(await history(shop), oldHistory)
  assert.deepEqual(await audit(), [2, 0, 2])
  assert.deepEqual(await checkpoint(), original)
  console.log('PASS travel, registration and locked fees remain in original ledger')
  console.log('PASS two real writers, single seal, immutable old history, successor collects once')
}
