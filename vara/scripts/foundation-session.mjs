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
  let preview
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
      assert.equal(call.args[0].toHex(), world.peers[7])
      assert.equal(call.args[3].toBigInt(), 0n)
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
  async function act(action, id) {
    preview = await council.preview({ action, id })
    assert.equal(preview.target, world.peers[7])
    const result = await council.submit(preview, () => {})
    console.log('Council', action, result)
    const evidence = await council.inclusion(result.block, result.block, result.tx)
    assert.equal(evidence.signer, owner)
    assert.equal(evidence.call, preview.call)
    const current = await council.snapshot()
    if (result.state !== 'confirmed') console.log('Governance', current.governance)
    assert.equal(result.state, 'confirmed')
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
  return { council, decide }
}
