// BC-0401: characterize ordinary payment and appointment permissions on disposable DEV accounts.
import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
import { u8aToHex } from '@polkadot/util'
import { unit } from '../dist/registry.js'
import { submit } from './chain.mjs'
import { withProjectNode } from './project-node.mjs'
import { DELAY, announcements, dispatch, finalized } from './project-control.mjs'

await withProjectNode(async ({ api, keyring, alice }) => {
  const { proxy, utility, balances } = api.tx
  const owner = u8aToHex(alice.publicKey)
  const nominee = keyring.addFromUri('//WorldDev//RestrictedNominee').publicKey
  const type = proxy.createPure.meta.args[0].type.toString()
  const roles = api.createType(type, 'Any').defKeys.filter((role) => role !== 'Any')
  assert(roles.length > 0)
  console.log(
    'DEV',
    api.runtimeVersion.specName.toString(),
    api.runtimeVersion.specVersion.toNumber(),
    roles,
  )
  const batch = (txs) => utility.batchAll(txs)
  const created = await dispatch(
    api,
    batch(roles.map((role) => proxy.createPure(role, DELAY, 0))),
    alice,
  )
  const accounts = created.filter((e) => e.section === 'proxy' && e.method === 'PureCreated')
  assert.equal(accounts.length, roles.length)
  const samples = roles.map((role, i) => {
    const pure = accounts[i].data[0].toHex()
    const recipient = keyring.addFromUri('//WorldDev//Recipient//' + i).publicKey
    const calls = [
      balances.transferKeepAlive(recipient, 2n * unit),
      proxy.addProxy(nominee, role, DELAY),
    ]
    return { role, pure, recipient, calls }
  })
  assert.equal(new Set(samples.map((s) => s.pure)).size, roles.length)
  await dispatch(
    api,
    batch(
      samples.flatMap(({ pure, calls }) => [
        balances.transferKeepAlive(pure, 2000n * unit),
        ...calls.map((call) => proxy.announce(pure, call.method.hash)),
      ]),
    ),
    alice,
  )
  const before = await finalized(api)
  const balance = async (view, who) => (await view.query.system.account(who)).data.free.toBigInt()
  let ready = 0
  for (const { role, pure, recipient, calls } of samples) {
    const [rows] = await before.view.query.proxy.proxies(pure)
    assert.equal(rows.length, 1)
    assert(
      rows[0].delegate.eq(owner) &&
        rows[0].proxyType.toString() === role &&
        rows[0].delay.eq(DELAY),
    )
    assert.equal(await balance(before.view, recipient), 0n)
    const queued = await announcements(before.view, pure, owner)
    assert.equal(queued.length, calls.length)
    for (const call of calls) {
      const entry = queued.find((row) => row.hash === call.method.hash.toHex())
      assert(entry)
      ready = Math.max(ready, entry.ready)
    }
  }
  console.log('Waiting for finalized height', ready)
  for (let i = 0; (await finalized(api)).height < ready; i++) {
    assert(i < 180, 'Finality timeout')
    await sleep(2000)
  }
  // The outer batch can succeed with a rejected inner call. Inspect every result.
  const events = await submit(
    batch(
      samples.flatMap(({ pure, role, calls }) =>
        calls.map((call) => proxy.proxyAnnounced(owner, pure, role, call.method)),
      ),
    ),
    alice,
  )
  const results = events
    .filter((e) => e.section === 'proxy' && e.method === 'ProxyExecuted')
    .map(({ data }) => {
      const result = data[0]
      if (result.isOk) return 'Allowed'
      const error = result.asErr
      assert(error.isModule, error.toString())
      const { section, name } = api.registry.findMetaError(error.asModule)
      assert.equal(name, 'CallFiltered', section + '.' + name)
      return name
    })
  assert.equal(results.length, 2 * samples.length)
  const after = await finalized(api)
  console.log('Finalized', after.height)
  for (const [i, { role, pure, recipient }] of samples.entries()) {
    const [pay, appoint] = results.slice(i * 2, i * 2 + 2)
    assert.equal(await balance(after.view, recipient), pay === 'Allowed' ? 2n * unit : 0n)
    const [rows] = await after.view.query.proxy.proxies(pure)
    assert.equal(rows.length, appoint === 'Allowed' ? 2 : 1)
    assert.equal(
      rows.some(
        (row) =>
          row.delegate.eq(nominee) && row.proxyType.toString() === role && row.delay.eq(DELAY),
      ),
      appoint === 'Allowed',
    )
    assert.equal((await announcements(after.view, pure, owner)).length, 0)
    console.log({ role, pay, appoint })
  }
  console.log('Screening only. No production authorization.')
})
