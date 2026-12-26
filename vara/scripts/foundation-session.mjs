// Exercise the same preview, signature and settlement checks as the Council browser.
import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
import { hexToU8a, u8aToHex } from '@polkadot/util'
import { bindCouncil } from '../dist/foundationCouncil.js'

export async function councilSession(ctx, world, pin) {
  const { api, ws, alice } = ctx
  const owner = u8aToHex(alice.publicKey)
  const site = 'http://127.0.0.1:4178'
  globalThis.location = { origin: site }
  const council = bindCouncil(site, pin, { api, ws, owner, program: world.registry }, world)
  let preview, expectedRole, expectedValue
  const signer = {
    async signRaw({ data, address }) {
      const message = hexToU8a(data)
      const fields = new TextDecoder().decode(message).split('\n')
      assert.deepEqual(fields.slice(0, 5), [
        'My AI World Council DEV login only',
        site,
        pin.network,
        world.world,
        alice.address,
      ])
      assert.equal(fields.length, 7)
      assert.equal(address, alice.address)
      return { id: 1, signature: u8aToHex(alice.sign(message)) }
    },
    async signPayload(data) {
      assert.equal(data.genesisHash, pin.network)
      const call = api.registry.createType('Call', data.method)
      assert.equal(call.hash.toHex(), preview.call)
      assert.equal(call.section, 'gear')
      assert.equal(call.method, 'sendMessage')
      assert.equal(call.args[0].toHex(), world.peers[expectedRole])
      assert.equal(call.args[3].toBigInt(), expectedValue)
      return {
        id: 2,
        ...api.registry.createType('ExtrinsicPayload', data, { version: data.version }).sign(alice),
      }
    },
  }
  globalThis.injectedWeb3 = {
    fixture: {
      enable: async () => ({ signer, accounts: { get: async () => [{ address: alice.address }] } }),
    },
  }
  await council.connect('fixture', () => {})
  assert.equal((await council.login(alice.address)).address, owner)
  async function act(action, id, fields = {}) {
    expectedRole = action === 'deposit' || action === 'confirmBurn' ? 10 : 7
    expectedValue = action === 'deposit' ? 1_000_000_000_000n : 0n
    preview = await council.preview({ ...fields, action, id })
    assert.equal(preview.target, world.peers[expectedRole])
    const result = await council.submit(preview, () => {})
    console.log('Council', action, result)
    const evidence = await council.inclusion(result.block, result.block, result.tx)
    assert.equal(evidence.signer, owner)
    assert.equal(evidence.call, preview.call)
    const current = await council.snapshot()
    assert.equal(result.program, 'accepted')
    assert.equal(result.state, action === 'scheduleRules' ? 'pending' : 'confirmed')
    return current
  }
  async function decide(action, id) {
    const proposed = await act(action)
    assert.equal(proposed.governance.latest, id)
    const voted = await act(action === 'grant' ? 'joint' : 'approve', id)
    const ready = voted.governance.motions[0].ready
    assert(ready)
    for (let i = 0; i < 30 && (await council.snapshot()).gear < ready; i++) await wait(1500)
    const done = await act('execute', id)
    assert.equal(done.governance.revoked, action === 'revoke')
    assert((await council.motion(done.hash, id)).executed >= ready)
    assert.equal((await council.motion(proposed.hash, id)).executed, 0)
  }
  async function verifyTreasury() {
    const hash = world.world
    const initial = await council.snapshot()
    assert.equal(initial.vault.available, '0')
    const funded = await act('deposit', undefined, { value: '1' })
    assert.equal(funded.vault.available, '1')
    const pending = await act('scheduleBurn', undefined, { hash, value: '0.25', delay: 60 })
    assert.equal(pending.vault.pending, '0.25')
    const done = await act('confirmBurn', undefined, { hash })
    assert.equal(done.vault.locked, '0.25')
    assert.equal(done.vault.available, '0.75')
    assert.equal(done.vault.burned, '0')
    assert.equal((await council.burnOrder(done.hash, hash)).status, 2)
    assert.equal((await council.snapshot(initial.hash)).vault.available, '0')
  }
  async function verifyRules() {
    const current = await council.snapshot()
    const start = current.gear + world.timing[6] + 10
    const next = await act('scheduleRules', undefined, {
      hash: pin.block,
      rules: {
        parent: 1,
        start,
        prices: ['0.01', '1', '2', '1', '0.0001'],
        burns: [10000, 5000, 5000, 5000, 10000],
        windows: [200, 9, 600, 5, 120],
      },
    })
    assert.equal(next.rules.next, start)
    for (let i = 0; i < 60 && (await council.snapshot()).gear < start; i++) await wait(1500)
    const active = await council.snapshot()
    assert.equal(active.rules.version, 2)
    assert.equal(active.rules.birth, '2')
    assert.equal(active.rules.window, 9)
    assert.equal(active.rules.buy, '1')
    assert.equal(active.rules.explore, '0.01')
    assert.equal((await council.snapshot(current.hash)).rules.birth, '1')
    console.log('Rule transition observed at', start, active.rules)
  }
  return { council, decide, verifyTreasury, verifyRules }
}
