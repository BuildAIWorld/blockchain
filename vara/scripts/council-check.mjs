// DEV integration only. No network or address arguments. Requires the separate Council fixture.
import assert from 'node:assert/strict'
import { setTimeout as sleep } from 'node:timers/promises'
import { Keyring } from '@polkadot/api'
import { u8aToHex, hexToU8a } from '@polkadot/util'
import { connectCouncil } from '../dist/councilRead.js'
import { open } from '../dist/council.js'
import pin from '../.local/council.json' with { type: 'json' }

const { api } = await connectCouncil(pin)
const keyring = new Keyring({ type: 'sr25519' })
const [alice, bob, charlie, dave, eve, ferdie] = [
  'Alice',
  'Bob',
  'Charlie',
  'Dave',
  'Eve',
  'Ferdie',
].map((name) => keyring.addFromUri('//' + name))
const key = (pair) => u8aToHex(pair.publicKey)
assert.equal(pin.control.creator, key(alice))
globalThis.location = { origin: 'http://127.0.0.1:4178' }
let person = alice,
  update,
  refuse = false,
  switchDuringSign = false
const accounts = () => [{ address: person.address, genesisHash: pin.network }]
globalThis.injectedWeb3 = {
  rehearsal: {
    enable: async () => ({
      accounts: {
        get: async () => accounts(),
        subscribe: (f) => {
          update = f
          return () => {
            update = null
          }
        },
      },
      signer: {
        signRaw: async ({ data, address }) => {
          assert.equal(address, person.address)
          return { id: 1, signature: u8aToHex(person.sign(hexToU8a(data))) }
        },
        signPayload: async (payload) => {
          assert.equal(payload.genesisHash, pin.network)
          assert.equal(api.createType('AccountId', payload.address).toHex(), key(person))
          if (refuse) throw Error('DENIED')
          const ext = api.registry.createType('ExtrinsicPayload', payload, {
            version: payload.version,
          })
          const signed = { id: 2, ...ext.sign(person) }
          if (switchDuringSign) {
            person = bob
            update(accounts())
          }
          return signed
        },
      },
    }),
  },
}
const client = await open(pin)
async function login(pair) {
  person = pair
  update(accounts())
  assert.equal((await client.login(pair.address)).address, key(pair))
}
async function tx(intent) {
  const preview = await client.preview(intent)
  const r = await client.submit(preview, () => {})
  console.log(intent.action, preview.digest, r)
  assert.notEqual(r.state, 'failed')
  const evidence = await client.inclusion(r.block, r.block, r.tx)
  assert.equal(evidence.signer, key(person))
  assert.equal(evidence.call, preview.call)
  assert.ok(evidence.events.includes('system.ExtrinsicSuccess'))
  return r
}
async function until(predicate) {
  for (let n = 0; n < 60; n++) {
    const world = await client.snapshot()
    if (predicate(world)) return world
    await sleep(2500)
  }
  throw Error('Deadline')
}
try {
  await client.connect('rehearsal', () => {})
  await login(alice)
  const s = await client.snapshot()
  assert.ok(s.finance.policy && s.governance)
  assert.ok((await client.land(s.hash, s.origins[0], 1)).revealed)
  const intent = {
    action: 'pay',
    target: key(bob),
    value: process.argv.includes('--actions') ? '0.012' : '0.013',
  }
  const preview = await client.preview(intent)
  await login(bob)
  await assert.rejects(
    client.submit(preview, () => {}),
    /STALE/,
  )
  if (s.finance.groups[0].members.length === 1)
    await assert.rejects(client.preview(intent), /NOT_AUTHORIZED/)
  await login(alice)
  refuse = true
  await assert.rejects(
    client.submit(await client.preview(intent), () => {}),
    /DENIED/,
  )
  refuse = false
  switchDuringSign = true
  await assert.rejects(
    client.submit(await client.preview(intent), () => assert.fail('Unexpected submission')),
    /SESSION/,
  )
  switchDuringSign = false
  await login(alice)
  console.log('PASS login, switch, rejection and read', s.hash)
  if (process.argv.includes('--settle')) {
    assert.equal(s.finance.groups.find((g) => g.proxy === 'Any').members.length, 3)
    const payment = { ...intent, value: '0.015' }
    const digest = (await client.preview(payment)).digest
    assert.equal((await tx(payment)).state, 'partial')
    await login(bob)
    assert.equal((await tx(payment)).state, 'confirmed')
    await login(charlie)
    await until((x) =>
      x.finance.announcements.some((a) => a.hash === digest && x.native >= a.height + 30),
    )
    const receipt = await tx({ ...payment, execute: true })
    assert.equal(receipt.state, 'confirmed')
    await assert.rejects(client.preview({ ...payment, execute: true }), /NO_ANNOUNCEMENT/)
    console.log('PASS public execution of a 2/3 payment and exact transfer attribution')
  }
  if (process.argv.includes('--withdraw')) {
    assert.equal(s.finance.groups.find((g) => g.proxy === 'Any').members.length, 3)
    const payment = { ...intent, value: '0.014' }
    const digest = (await client.preview(payment)).digest
    assert.equal((await tx(payment)).state, 'partial')
    await login(bob)
    assert.equal((await tx(payment)).state, 'confirmed')
    await assert.rejects(client.preview({ ...payment, execute: true }), /EARLY/)
    const withdrawal = { action: 'withdraw', hash: digest }
    assert.equal((await tx(withdrawal)).state, 'partial')
    await login(alice)
    assert.equal((await tx(withdrawal)).state, 'confirmed')
    await assert.rejects(client.preview({ ...payment, execute: true }), /NO_ANNOUNCEMENT/)
    console.log('PASS early execution blocked and finance withdrawal')
  }
  if (process.argv.includes('--veto')) {
    const setup = { action: 'vetoGroup', members: pin.groups[2] }
    if (!s.finance.groups.some((g) => g.proxy === 'CancelProxy')) {
      if (!s.finance.announcements.length) {
        if (!s.finance.approvals.length) assert.equal((await tx(setup)).state, 'partial')
        await login(bob)
        assert.equal((await tx(setup)).state, 'confirmed')
      }
      await until((x) => x.finance.announcements.some((a) => x.native >= a.height + 30))
      await login(alice)
      assert.equal((await tx({ ...setup, execute: true })).state, 'confirmed')
    }
    const payment = { ...intent, value: '0.012' }
    if (!s.finance.announcements.length) {
      assert.equal((await tx(payment)).state, 'partial')
      await login(bob)
      assert.equal((await tx(payment)).state, 'confirmed')
    }
    const [notice] = (await client.snapshot()).finance.announcements
    assert.equal(
      notice.hash,
      api.tx.balances.transferKeepAlive(key(bob), 12000000000n).method.hash.toHex(),
    )
    await login(eve)
    await assert.rejects(client.preview(intent), /NOT_AUTHORIZED/)
    const reject = { action: 'reject', hash: notice.hash }
    assert.equal((await tx(reject)).state, 'partial')
    await login(ferdie)
    assert.equal((await tx(reject)).state, 'confirmed')
    await assert.rejects(client.preview({ ...payment, execute: true }), /NO_ANNOUNCEMENT/)
    console.log('PASS independent veto, no payment authority, vetoed announcement cannot execute')
  }
  if (process.argv.includes('--revoke')) {
    assert.ok(s.governance.activated && !s.governance.revoked)
    if (s.governance.motions[0]?.action !== 2) await tx({ action: 'revoke' })
    const m = (await client.snapshot()).governance.motions[0]
    const id = m.id
    assert.equal(m.action, 2)
    await login(charlie)
    await assert.rejects(client.preview({ action: 'technical', id }), /NOT_AUTHORIZED/)
    await login(alice)
    if (!m.approvals.length) await tx({ action: 'approve', id })
    await until((x) => x.governance.motions[0].ready && x.gear >= x.governance.motions[0].ready)
    await tx({ action: 'execute', id })
    if (!(await client.snapshot()).governance.stopped) await tx({ action: 'relay' })
    assert.ok((await client.snapshot()).governance.stopped)
    console.log('PASS revocation with governance only and issuer stop')
  }
  if (process.argv.includes('--offices')) {
    const stale = await client.preview({ action: 'appoint', role: 1, target: key(bob) })
    await tx({ action: 'resign', role: 1, target: key(charlie) })
    await assert.rejects(
      client.submit(stale, () => {}),
      /STALE/,
    )
    const { governance } = await until((s) => s.governance.changes[0].ready <= s.gear)
    const id = governance.changes[0].id
    await login(dave)
    assert.equal((await tx({ action: 'finish', id })).state, 'confirmed')
    const next = await client.snapshot()
    assert.equal(next.governance.offices[0].holder, key(charlie))
    assert.equal(next.governance.offices[1].holder, key(alice))
    assert.deepEqual(next.finance.groups, s.finance.groups)
    await login(alice)
    await assert.rejects(
      client.preview({ action: 'appoint', role: 1, target: key(dave) }),
      /NOT_AUTHORIZED/,
    )
    console.log('PASS public handover, independent roles and stale preview')
  }
  if (process.argv.includes('--rotation')) {
    for (const members of pin.groups.slice(0, 2)) {
      const action = { action: 'rotate', members }
      const current = await client.snapshot()
      const group = current.finance.groups.find((r) => r.proxy === 'Any')
      if (members.every((m) => group.members.includes(m))) continue
      let digest
      if (!current.finance.announcements.length) {
        const first = await tx(action)
        if (group.members.length === 3) {
          assert.equal(first.state, 'partial')
          await assert.rejects(client.preview(action), /DUPLICATE/)
          await login(bob)
          assert.equal((await tx(action)).state, 'confirmed')
          await login(alice)
        }
      }
      const announced = await client.snapshot()
      digest = announced.finance.announcements[0].hash
      await until((x) =>
        x.finance.announcements.some((a) => a.hash === digest && x.native >= a.height + 30),
      )
      assert.equal((await tx({ ...action, execute: true })).state, 'confirmed')
      assert.equal((await client.snapshot()).governance.offices[0].holder, key(alice))
    }
    await login(charlie)
    await assert.rejects(client.preview(intent), /NOT_AUTHORIZED/)
    console.log('PASS 1/1 to 2/3 and replacement, outgoing signer blocked')
  }
  if (process.argv.includes('--actions')) {
    const f = s.finance
    if (!f.announcements.length) await tx(intent)
    let state = await client.snapshot()
    if (!state.governance.latest) await tx({ action: 'grant' })
    state = await client.snapshot()
    const id = state.governance.latest
    let m = await client.motion(state.hash, id)
    if (!m.technical) await tx({ action: 'technical', id })
    if (!m.approvals.length) await tx({ action: 'approve', id })
    if (!m.executed) {
      await until((x) => x.governance.motions[0].ready && x.gear >= x.governance.motions[0].ready)
      await tx({ action: 'execute', id })
    }
    if (!(await client.snapshot()).governance.activated) await tx({ action: 'relay' })
    assert.ok((await client.snapshot()).governance.activated)
    const next = await client.snapshot()
    if (!next.governance.latestChange) await tx({ action: 'appoint', role: 2, target: key(dave) })
    const pending = (await client.snapshot()).governance.offices[1].pending
    if (pending) await tx({ action: 'cancel', id: pending })
    await until((x) =>
      x.finance.announcements.some((a) => a.hash === preview.digest && x.native >= a.height + 30),
    )
    const pay = await tx({ ...intent, execute: true })
    assert.equal(pay.state, 'confirmed')
    console.log(
      'PASS separate approvals, execution, ledger, office cancellation and native payment',
    )
  }
} finally {
  client.close()
  await api.disconnect()
}
