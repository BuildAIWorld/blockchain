import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { hexToString } from '@polkadot/util'
import { address } from '../sdk/address.js'
import { councilSession } from '../sdk/council.js'
import { VARA_LOCAL } from '../sdk/config.js'
import type { Pin, Preview, World } from '../sdk/councilTypes.js'

const key = (n: number) => '0x' + n.toString(16).padStart(2, '0').repeat(32)
const owner = address.toSS58(key(1))
const other = key(2)
const site = 'http://127.0.0.1:4178'
const noop = () => {}
type Row = { address: string; genesisHash?: string }
type Args = Parameters<typeof councilSession>

async function fixture(t: TestContext) {
  const state = {
    rows: [{ address: owner, genesisHash: VARA_LOCAL }, { address: other }] as Row[],
    notify: (_: Row[]) => {},
    disconnect: noop,
    signing: noop,
    signedBy: owner,
    call: key(3),
    native: 10,
    authority: 'leader',
    sends: 0,
    requests: [] as string[],
    challenges: [] as string[],
  }
  const accounts = {
    get: async () => state.rows,
    subscribe(fn: typeof state.notify) {
      state.notify = fn
      return noop
    },
  }
  const signer = {
    async signPayload(raw: string) {
      state.requests.push(raw)
      state.signing()
    },
  }
  const injectedWeb3 = {
    wallet: { enable: async () => ({ accounts, signer }) },
    observer: { enable: async () => ({ accounts }) },
    legacy: {
      enable: async () => ({
        accounts,
        signer: {
          ...signer,
          async signRaw({ data }: { data: string }) {
            state.challenges.push(hexToString(data))
            return { signature: '0x' }
          },
        },
      }),
    },
  }
  Object.assign(globalThis, { location: { origin: site }, injectedWeb3 })
  t.after(() => {
    Reflect.deleteProperty(globalThis, 'location')
    Reflect.deleteProperty(globalThis, 'injectedWeb3')
  })
  const reg = {
    ws: {
      isConnected: true,
      on(_: string, fn: () => void) {
        state.disconnect = fn
        return noop
      },
    },
    api: { disconnect: noop },
  } as unknown as Args[2]
  const reader = {
    snapshot: async () => ({ native: state.native }) as World,
  } as Args[3]
  const plan: Args[4] = async (_, __, s, id, intent) => {
    const preview: Preview = {
      signer: id, action: intent.action, target: key(4), digest: key(5), params: '{}',
      fee: '1', gas: '0', validBefore: s.native + 16, at: key(6), effectiveAfter: 0,
      call: key(3), authorization: state.authority,
    }
    const tx = {
      method: { hash: { toHex: () => state.call } },
      get signer() { return state.signedBy },
      hash: { toHex: () => key(7) },
      async signAsync(raw: string, options: { signer: typeof signer; era: number }) {
        assert.equal(options.era, 16)
        await options.signer.signPayload(raw)
      },
      async send(report: (result: unknown) => void) {
        state.sends++
        report({
          status: { isFinalized: true, asFinalized: { toHex: () => key(8) } },
          events: [],
        })
        return noop
      },
    }
    return { preview, tx: tx as unknown as Awaited<ReturnType<Args[4]>>['tx'], native: false, partial: false }
  }
  const pin = { network: VARA_LOCAL, root: { origin: key(9) } } as Pin
  const client = councilSession(site, pin, reg, reader, plan)
  t.after(() => client.close())
  await client.connect('wallet', noop)
  const preview = () => client.preview({ action: 'scheduleRules' })
  const submit = (p: Preview) => client.submit(p, noop)
  return { state, client, preview, submit }
}

test('Council transaction-only extension signs once at submission with its original SS58 address', async (t) => {
  const { state, client, preview, submit } = await fixture(t)
  await assert.rejects(preview(), /SESSION/)
  await assert.rejects(client.login(owner), /SESSION/)
  assert.equal(await client.selectAccount(owner), key(1))
  const p = await preview()
  assert.equal(p.signer, key(1))
  assert.deepEqual(state.requests, [])
  await assert.rejects(submit({ ...p, target: key(5) }), /STALE/)
  assert.equal((await submit(p)).tx, key(7))
  await assert.rejects(submit(p), /STALE/)
  assert.deepEqual(state.requests, [owner])
  assert.equal(state.sends, 1)
})

test('Council only requests the old login proof explicitly and rejects invalid proofs', async (t) => {
  const { state, client, preview } = await fixture(t)
  await client.connect('legacy', noop)
  await client.selectAccount(owner)
  await preview()
  assert.equal(state.challenges.length, 0)
  await assert.rejects(client.login(owner), /LOGIN/)
  assert.equal(state.challenges.length, 1)
  assert.deepEqual(state.challenges[0]!.split('\n').slice(0, 5), [
    'My AI World Council DEV login only', site, VARA_LOCAL, key(9), owner,
  ])
  await assert.rejects(preview(), /SESSION/)
  await assert.rejects(client.connect('observer', noop), /SIGNING_UNAVAILABLE/)
})

test('Council invalidates the old preview and ignores late selections, wrong networks and disconnects', async (t) => {
  const { state, client, preview, submit } = await fixture(t)
  const late = client.selectAccount(owner)
  assert.equal(await client.selectAccount(other), other)
  await assert.rejects(late, /SESSION/)
  const p = await preview()
  assert.equal(p.signer, other)
  await client.selectAccount(owner)
  await assert.rejects(submit(p), /STALE/)
  state.notify(state.rows)
  await assert.rejects(preview(), /SESSION/)
  await assert.rejects(client.selectAccount(key(1)), /SESSION/)
  state.rows = [{ address: owner, genesisHash: key(10) }]
  await assert.rejects(client.selectAccount(owner), /SESSION/)
  state.rows = [{ address: owner }]
  await client.selectAccount(owner)
  const pending = preview()
  state.disconnect()
  await assert.rejects(pending, /SESSION/)
  await assert.rejects(preview(), /SESSION/)
  assert.deepEqual(state.requests, [])
})

test('Council rejects expired and revoked previews before signing', async (t) => {
  const { state, client, preview, submit } = await fixture(t)
  await client.selectAccount(owner)
  const expired = await preview()
  state.native += 16
  await assert.rejects(submit(expired), /STALE/)
  const revoked = await preview()
  state.rows = []
  await assert.rejects(submit(revoked), /SESSION/)
  state.rows = [{ address: owner }]
  await assert.rejects(preview(), /SESSION/)
  assert.deepEqual(state.requests, [])
})

for (const reason of ['refusal', 'authority', 'account', 'signer', 'call', 'logout']) {
  test('Council does not broadcast after a signing-time change: ' + reason, async (t) => {
    const { state, client, preview, submit } = await fixture(t)
    await client.selectAccount(owner)
    const p = await preview()
    state.signing = () => {
      if (reason === 'refusal') throw Error('REFUSED')
      if (reason === 'authority') state.authority = 'revoked'
      if (reason === 'account') state.notify([{ address: other }])
      if (reason === 'signer') state.signedBy = other
      if (reason === 'call') state.call = key(11)
      if (reason === 'logout') client.logout()
    }
    await assert.rejects(submit(p), /REFUSED|STALE|SESSION/)
    await assert.rejects(submit(p), /STALE/)
    assert.deepEqual(state.requests, [owner])
    assert.equal(state.sends, 0)
  })
}
