import { succession } from './foundation-succession.mjs'
// Charter, reserved issuance and revocation. Only disposable Development chains.
import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
import { blake2AsHex } from '@polkadot/util-crypto'
import { u8aToHex } from '@polkadot/util'
import { unit } from '../dist/registry.js'
import { buildPrograms } from './foundation-build.mjs'
import { deploy } from './foundation-deploy.mjs'
import { withProjectNode } from './project-node.mjs'
import { record } from './measure.mjs'

export async function council(s) {
  const { owner, api, read, call, batch, address, encode, page } = s
  const now = async () => Number((await api.query.gear.blockNumber()).toString())
  const edition = blake2AsHex('M004/Workshop/1')
  const one = encode('u64', 1)
  const grant = () =>
    read(5, 'Trade.Issuer', 'Option<((H256,(u32,u32,u32),[u64;2],u64),u64,u64,u32,u32)>', one, 7)
  const status = () =>
    read(
      0,
      'Admission.Status',
      '(Option<(H256,H256,u8,u32)>,u32,Option<(H256,H256,u32,u32)>,Option<(H256,H256,H256,u32)>)',
      '',
      2,
    )
  const motion = (id) =>
    read(
      7,
      'Governance.Motion',
      'Option<(u8,H256,u32,u8,u32,u32,Option<H256>,Vec<H256>,Vec<(u64,H256,u64,u32)>,u32)>',
      id.slice(2),
      2,
    )
  const propose = (action) =>
    call(7, 'Governance.Propose', encode('(u8,H256,u64)', [action, edition, 0]))
  const authorize = async (action, extra = []) => {
    const [seq, id] = await read(7, 'Governance.Latest', 'Option<(u64,H256)>', '', 2)
    assert.equal(seq, action)
    const [stored, bytes] = await read(
      7,
      'Review.Preimage',
      'Option<(H256,Bytes)>',
      encode('u64', seq),
      3,
    )
    assert.equal(stored, id)
    assert.equal(blake2AsHex(bytes), id)
    const raw = id.slice(2)
    const execute = () => call(7, 'Governance.Execute', raw, 0, 80000000000)
    await batch(
      'approve-' + action,
      call(7, 'Governance.Approve', raw + (action === 1 ? '03' : '02')),
      execute(),
      ...extra,
    )
    const m = await motion(id)
    assert.equal(m[0], action)
    assert.equal(m[9], 0)
    assert(m[5] > 0)
    for (let i = 0; i < 45 && (await now()) < m[5]; i++) await wait(1000)
    await batch('execute-' + action, execute(), execute())
    const receipt = await motion(id)
    assert(receipt[9] >= m[5])
    const registered = await status()
    const issuer = await grant()
    record({ kind: 'decision', action, receipt, registered, issuer })
    assert.deepEqual(registered[0]?.slice(0, 3), [id, edition, action])
    assert(registered[1] > 0)
    assert.deepEqual(issuer[0], [address(9), [10, 1, 1], [2, 0], 2])
    assert.equal(issuer[4] !== 0, action === 2)
  }
  const territory = await read(
    4,
    'GeographyView.Territory',
    '(u32,u64,u32,u64,u64,Vec<u64>)',
    '',
    5,
  )
  const c = territory[5][0]
  const scope = [0, 1]
  const end = async () => (await now()) + 95
  await batch(
    'charter',
    propose(1),
    call(8, 'Stake.Lock', '', unit),
    call(
      3,
      'Birth.Apply',
      encode('(u128,u64,Text,u32,u8,u32,u32,(u32,u32),Option<(u32,H256)>)', [
        1,
        c,
        'Maker',
        24,
        0,
        1,
        await end(),
        scope,
        null,
      ]),
      unit,
      110000000000,
    ),
    call(0, 'Admission.Decision', encode('(H256,H256,u8,u32)', [edition, edition, 2, 0])),
  )
  assert.equal((await status())[0], null)
  assert.equal(await grant(), null)
  const bond = () => read(8, 'Stake.Position', 'Option<(u32,u32)>', owner.slice(2), 2)
  const locked = await bond()
  assert.equal(locked[1] - locked[0], 300)
  await authorize(1, [
    call(8, 'Stake.Withdraw'),
    call(
      5,
      'Operations.Buy',
      encode('(u128,u64,Vec<u64>,(u64,u32),u32,Vec<u8>,(u32,u32),((u64,u64),(u16,Vec<u8>),u128))', [
        3,
        1,
        [c],
        [1, 1],
        await end(),
        [0],
        scope,
        [[c, 0], [0, []], 0],
      ]),
      unit,
      85000000000,
    ),
    call(7, 'Governance.EnrollVoter', one + one, 0, 50000000000),
  ])
  assert.deepEqual(await bond(), locked)
  const voter = await read(7, 'Governance.Voter', 'Option<(H256,u64,u32,u32)>', one, 2)
  assert.deepEqual(voter?.slice(0, 2), [owner, 1])
  assert.equal(voter[3], locked[1])
  const stock = page.find((p) => p[0] === c)[6][0]
  await batch(
    'harvest',
    call(
      5,
      'Operations.Harvest',
      encode('(u128,u64,u64,u8,u32,u32,u64,(u64,u32),u32,(u32,u32))', [
        4,
        1,
        c,
        0,
        stock,
        2,
        1,
        [1, 1],
        await end(),
        scope,
      ]),
      0,
      55000000000,
    ),
  )
  const inventory = () => read(5, 'Estate.Inventory', '(u64,u64,u64)', one, 3)
  assert.equal((await inventory())[1], 2)
  const reserve = async (n, last) =>
    call(
      5,
      'Trade.Reserve',
      encode('(u128,u64,u64,(u64,u32),u64,u32,(u32,u32))', [
        n,
        1,
        1,
        [1, 1],
        last,
        await end(),
        scope,
      ]),
      0,
      55000000000,
    )
  await batch('reserve', await reserve(5, 0))
  assert.equal((await grant())[1], 1)
  const make = () => call(9, 'Craft.Make', one + one, 0, 55000000000)
  await batch('manufacture', make(), make(), propose(2))
  const item = () => read(9, 'Craft.Item', 'Option<(H256,u64,u64)>', one, 2)
  assert.deepEqual(await item(), [address(5), 1, 1])
  assert.deepEqual((await grant()).slice(1, 3), [0, 1])
  assert.equal((await inventory())[1], 0)
  await authorize(2)
  await batch('retry-revoked', await reserve(6, 1), propose(1), call(0, 'Admission.Deliver'))
  assert.equal(await read(5, 'Trade.LatestOrder', 'u64', one, 7), 1)
  assert.equal((await read(7, 'Governance.Latest', 'Option<(u64,H256)>', '', 2))[0], 2)
  assert.deepEqual((await grant()).slice(1, 3), [0, 1])
  assert.deepEqual(await item(), [address(5), 1, 1])
  record({
    kind: 'checked',
    voter,
    locked,
    item: await item(),
    grant: await grant(),
  })
}
if (import.meta.main) {
  const programs = buildPrograms()
  await withProjectNode(async (ctx) => {
    const { alice, operator, solara } = ctx
    const id = (pair) => u8aToHex(pair.publicKey)
    const session = await deploy(ctx, programs, {
      charter: [id(alice), [id(operator), id(solara)]],
    })
    await council(session)
    await succession(ctx, session, programs)
  })
}
