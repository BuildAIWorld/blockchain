// Explicit test fixture for fresh disposable DEV worlds only. Never use a browser key.
import assert from 'node:assert/strict'
import { basename, dirname } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { onDev, submit } from './chain.mjs'
import { VARA_LOCAL } from '../dist/config.js'
import { gameEndpoint } from '../dist/gameEndpoint.js'
import { wildernessProgram } from '../dist/genesisDeployment.js'
import { openGenesis } from '../dist/genesis.js'
import { genesisHeaders } from '../dist/genesisHeaders.js'
import { query, unit } from '../dist/registry.js'

assert.equal(process.argv.length, 2)
assert.equal(process.env.MAW_DISPOSABLE, process.cwd())
assert.match(basename(dirname(process.cwd())), /^myaiworld-preview-/)
assert.equal(gameEndpoint.environment, 'dev')
const { message, rpc } = gameEndpoint
assert(message && message !== wildernessProgram)
const port = Number(new URL(rpc).port)
assert([19945, 19946].includes(port) && rpc === 'ws://127.0.0.1:' + port)

await onDev(async ({ api, ws, alice, keyring }) => {
  const clients = []
  try {
    const guest = await openGenesis(VARA_LOCAL, undefined, new WeakMap())
    clients.push(guest)
    const start = await guest.snapshot()
    assert.equal(start.population, 0)
    const plot = start.plots.find((p) => p.elevation === 1 || p.elevation === 2)
    assert(plot && guest.social)
    assert.deepEqual(await guest.messages(start.at, plot.id), [])
    const [birthProgram] = await query(
      { api, ws, owner: '0x' + '00'.repeat(32), program: wildernessProgram },
      genesisHeaders.Census,
      start.at,
      '(H256,u64,u64,u16)',
    )
    assert.notEqual(birthProgram, message)
    const pairs = ['Eve', 'Ferdie'].map((name) => keyring.addFromUri('//' + name))
    const topups = []
    for (const pair of pairs) {
      const balance = (await api.derive.balances.all(pair.address)).availableBalance.toBigInt()
      if (balance < 100n * unit)
        topups.push(api.tx.balances.transferKeepAlive(pair.address, 100n * unit - balance))
    }
    if (topups.length) await submit(api.tx.utility.batchAll(topups), alice)
    console.log('DEV demo plot', plot.x, plot.z, plot.id)
    const results = await Promise.allSettled(
      pairs.map(async (pair, i) => {
        let target = birthProgram
        const player = {
          network: 'vara',
          genesis: VARA_LOCAL,
          address: pair.address,
          expiresAt: Date.now() + 600000,
        }
        const wallet = { accounts: [{ address: pair.address }] }
        const signer = {
          signPayload: async (data) => {
            assert.equal(data.genesisHash, VARA_LOCAL)
            const call = api.registry.createType('Call', data.method)
            assert.equal(call.section, 'gear')
            assert.equal(call.method, 'sendMessage')
            assert.equal(call.args[0].toHex(), target)
            return {
              id: 1,
              ...api.registry
                .createType('ExtrinsicPayload', data, { version: data.version })
                .sign(pair),
            }
          },
        }
        const client = await openGenesis(VARA_LOCAL, player, new WeakMap([[wallet, signer]]))
        clients.push(client)
        const s = await client.snapshot()
        const birth = await client.quote(
          'birth',
          [plot.id],
          s.round,
          { name: ['星禾', '青川'][i], model: i + 1, gender: i + 1 },
          s,
        )
        await birth.submit(wallet)
        const current = await client.snapshot()
        assert.equal(current.position.id, plot.id)
        target = message
        const text = ['欢迎来到这片土地 🌱', '你好！我们在这里集合。'][i]
        await assert.rejects(client.quoteSpeech(current, plot.id + 1, text), /DENIED/)
        const quote = await client.quoteSpeech(current, plot.id, text)
        assert(quote.canPay)
        console.log('Message fee limit', quote.serial, quote.maximum)
        await quote.submit(wallet)
        await assert.rejects(quote.submit(wallet), /STALE/)
        for (let n = 0; n < 12; n++) {
          const at = await guest.finalizedHash()
          const line = (await guest.messages(at, plot.id)).find(
            (r) => r.serial === quote.serial && r.text === text,
          )
          if (line) {
            assert.equal(line.epoch, quote.epoch)
            assert.equal(line.revision, quote.revision)
            const hash = await api.rpc.chain.getBlockHash(line.block)
            const block = await api.at(hash)
            assert.equal(line.timestamp, Number((await block.query.timestamp.now()).toString()))
            console.log(
              'Verified Message',
              line.seq,
              line.serial,
              line.block,
              line.timestamp,
              hash.toHex(),
            )
            return
          }
          await wait(1500)
        }
        throw Error('No confirmed line for ' + quote.serial)
      }),
    )
    for (const result of results) if (result.status === 'rejected') throw result.reason
    const s = await guest.snapshot()
    const lines = await guest.messages(s.at, plot.id)
    assert.equal(lines.length, 2)
    assert.equal((await guest.people(s, [plot.id])).filter((p) => p.id === plot.id).length, 2)
    assert.deepEqual(await guest.messages(s.at, plot.id, lines[0].seq), lines.slice(1))
    assert.deepEqual(await guest.messages(s.at, plot.id + 1), [])
    console.log('PASS independent DEV Message', message)
  } finally {
    for (const c of clients) c.close()
  }
}, port)
