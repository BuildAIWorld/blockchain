// Local builds only. Use the same wallet refusal check as the Council rehearsal.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { chromium } from 'playwright-core'
import { setTimeout as wait } from 'node:timers/promises'
import { encodeAddress } from '@polkadot/util-crypto'
import { connectReader } from '../dist/transactions.js'
import { formatVara, openFoundationGame } from '../dist/wallet.js'
import { openFoundation, selector } from '../dist/foundation.js'
import { measureReads } from './foundation-reads.mjs'
import { verifyLogin } from './council-chrome.mjs'

import { validateDeployment } from '../dist/publicDeployment.js'

const input = process.env.MAW_GAME_PIN
const released = input && validateDeployment(JSON.parse(readFileSync(input)), 'game')
const world = released
  ? { ...released.world, game: released.pin }
  : JSON.parse(readFileSync('dist/foundation.world.json'))
const pins = released ? [] : JSON.parse(readFileSync('dist/foundation.council.json'))
const gameOnly = Object.hasOwn(world, 'game')
assert.equal(pins.length, gameOnly ? 0 : 1)
const pin = gameOnly ? world.game : pins[0]
// A retired game address from 6852d7b, used only as an invalid directory in this test.
const retired = '0xe6ff509372f66cf779242718e898c456a49448aead50b871b0683262f8f88726'
async function rejectGamePins() {
  const open = async (override, genesis = pin.network) => {
    const client = await openFoundationGame({ ...world, ...override }, genesis)
    client.close()
  }
  await open({})
  await assert.rejects(open({}, pin.block), /QUOTE_CHANGED/)
  await assert.rejects(open({ first: pin.network }), /DEV_CHAIN/)
  await assert.rejects(open({ world: pin.block }), /WORLD_BINDING/)
  await assert.rejects(open({ registry: '0x' + '00'.repeat(32) }), /WORLD_BINDING/)
  await assert.rejects(
    open({ registry: retired }),
    /Invalid contract reply|Program not found|8000: Runtime error: .*Failed to get last message from the queue/i,
  )
  await open({})
  console.log('Game SDK rejected wrong network, first block, world, empty and retired directory')
}
const builds = [
  ['web', '.local/foundation', 4177],
  ['council', 'dist-council', 4178],
].slice(0, gameOnly ? 1 : 2)
const servers = []
async function serve([repo, dir, port]) {
  const child = spawn(
    process.execPath,
    [
      'node_modules/vite/bin/vite.js',
      'preview',
      '--outDir',
      dir,
      '--host',
      '127.0.0.1',
      '--port',
      String(port),
      '--strictPort',
    ],
    { cwd: '../../' + repo, stdio: ['ignore', 'pipe', 'inherit'] },
  )
  servers.push(child)
  let output = ''
  child.stdout.on('data', (b) => {
    output += b
  })
  for (let i = 0; i < 100 && !output.includes('127.0.0.1:' + port); i++) {
    assert.equal(child.exitCode, null, repo + ' preview exited')
    await wait(100)
  }
  assert(output.includes('127.0.0.1:' + port))
  return 'http://127.0.0.1:' + port
}
const browser = await chromium.launch({ channel: 'chrome' })
let page
try {
  await rejectGamePins()
  const live = process.argv[2] === '--running'
  assert(!live || gameOnly)
  const [web, council] = live ? ['http://127.0.0.1:4177'] : await Promise.all(builds.map(serve))
  const errors = []
  page = await browser.newPage({ locale: 'zh-CN', viewport: { width: 1440, height: 960 } })
  page.setDefaultTimeout(22000)
  page.on('pageerror', (err) => {
    errors.push(err.message)
    console.error(err)
  })
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url())
    if ([web, council].includes(url.origin) && !url.pathname.startsWith('/api/'))
      return route.continue()
    errors.push(url.origin)
    return route.abort()
  })
  const territory = selector(4, 'GeographyView.Territory').header
  const webBlocks = new Set()
  let offline = false
  page.on('websocket', (ws) =>
    ws.on('framesent', ({ payload }) => {
      if (!page.url().startsWith(web)) return
      const msg = JSON.parse(String(payload))
      if (msg.method === 'gear_calculateReplyForHandle' && msg.params[2] === territory)
        webBlocks.add(msg.params[5])
    }),
  )
  await page.routeWebSocket('**', (socket) => {
    if (offline) return void socket.close()
    if (new URL(socket.url()).origin === 'ws://127.0.0.1:9944') socket.connectToServer()
    else {
      errors.push(socket.url())
      void socket.close()
    }
  })
  await page.goto(web + '/#/vara')
  assert.equal(await page.locator('.origin-trigger b').innerText(), '12')
  await page.locator('.world-clock').waitFor()
  await page.locator('.atlas-tools button').first().click()
  const stats = await page.locator('.wild-stats').innerText()
  assert(stats.includes('DEV v' + pin.deployment + ' · schema'))
  console.log('Web', stats)
  const frames = [...webBlocks]
  assert(frames.length > 0)
  const height = Number(stats.match(/schema \d+ · #(\d+)/)[1])
  offline = true
  await page.reload()
  // The direct reader declares an unavailable endpoint after its 45 s watchdog.
  await page.locator('.world-status button').waitFor({ timeout: 60000 })
  assert.equal(await page.locator('.birth-review .wild-go').count(), 0)
  offline = false
  await page.locator('.world-status button').click()
  await page.locator('.origin-trigger').waitFor()
  console.log('Web RPC unavailable and restored')
  // Reconnect an injected DEV account. Reject every transaction after decoding the target.
  // A fresh unchartered DEV game has no governance seat. Use Alice's public account.
  const address = encodeAddress(
    gameOnly
      ? '0xd43593c715fdd31c61141abd04a99fd6822c8558854ccde39a5684e7a56da27d'
      : pin.root.charter.founder,
  )
  const signed = []
  await page.exposeFunction('walletPreview', (data) => signed.push(data))
  await page.addInitScript(
    ({ web, address, genesis }) => {
      if (location.origin !== web) return
      // Verify the copied text without touching the system clipboard.
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText: async (value) => {
            window.copiedAddress = value
          },
        },
      })
      sessionStorage.setItem(
        'myaiworld.direct.wallet',
        JSON.stringify({ provider: 'fixture', address, genesis }),
      )
      window.injectedWeb3 = {
        fixture: {
          enable: async () => ({
            accounts: { get: async () => [{ address }] },
            signer: {
              signPayload: async (data) => {
                await window.walletPreview(data)
                throw Error('DENIED')
              },
            },
          }),
        },
      }
    },
    { web, address, genesis: pin.network },
  )
  await page.reload()
  await page.locator('[data-stage="newcomer"]').waitFor()
  const display = encodeAddress(address, 137)
  assert.match(await page.locator('button.wallet').innerText(), /钱包已连接/)
  await page.locator('button.wallet').click()
  const copy = page.locator('.current-wallet .copy-value button')
  assert.equal(await copy.getAttribute('title'), display)
  await copy.click()
  assert.equal(await page.evaluate(() => window.copiedAddress), display)
  const account = await connectReader(
    { genesis: pin.network, network: 'vara', address },
    pin.root.address,
  )
  try {
    const funds = await account.registry.api.derive.balances.all(address)
    const expected = formatVara(funds.availableBalance.toBigInt())
    const balance = page.locator('.resident-dialog .native-balance .amount strong')
    await balance.filter({ hasText: /[0-9]/ }).waitFor()
    assert.equal((await balance.textContent()).replaceAll(',', ''), expected)
    assert.equal(await page.locator('.resident-services').count(), 0)
    assert.doesNotMatch(await page.locator('.resident-dialog').innerText(), /工坊|治理|质押/)
    assert.equal(signed.length, 0)
    console.log('Unregistered wallet balance matches native available funds')
  } finally {
    account.close()
  }
  await page.locator('.resident-dialog button.close').click()
  const choose = page.locator('.journey-choices .wild-go')
  await choose.click()
  if (!(await page.locator('dialog.birth').isVisible())) await choose.click()
  await page.locator('.birth fieldset input').fill('Visitor')
  await page.locator('.birth fieldset .wild-go').click()
  await page.locator('.birth-consent input').check()
  await page.locator('.birth-review .wild-go').click()
  await page.waitForFunction(() => !!document.querySelector('.birth fieldset [role=alert]'))
  assert.equal(signed.length, 1)
  assert.equal(signed[0].genesisHash, pin.network)
  assert.equal(encodeAddress(signed[0].address, 137), display)
  const game = await connectReader({ genesis: pin.network, network: 'vara' }, pin.root.address)
  try {
    const call = game.registry.api.registry.createType('Call', signed[0].method)
    assert.equal(call.section, 'gear')
    assert.equal(call.method, 'sendMessage')
    assert.equal(call.args[0].toHex(), pin.birth)
    assert.equal(call.args[3].toBigInt(), 1000000000000n)
    console.log('Resident preview refused', pin.birth)
  } finally {
    game.close()
  }
  if (!gameOnly) await checkCouncil(council, frames, height, stats)
  assert.deepEqual(errors, [])
} catch (error) {
  console.error((await page?.locator('body').innerText())?.slice(-1250))
  throw error
} finally {
  for (const child of servers) child.kill()
  await browser.close()
}

async function checkCouncil(council, frames, height, stats) {
  await page.goto(council + '/#/project')
  await page.locator('.indicators strong').first().waitFor()
  const hash = await page.locator('.finality code').getAttribute('title')
  await page.getByText('固定快照').click()
  await page.reload()
  await page.locator('.indicators strong').first().waitFor()
  assert.equal(await page.locator('.finality code').getAttribute('title'), hash)
  assert(await page.locator('.wallet').isDisabled())
  await page.getByText('最新快照').click()
  await page.locator('.council-tabs a').nth(1).click()
  await page.locator('.parcel-map').waitFor()
  const summary = await page.evaluate(
    async ({ hash, pin, frames, height, retired }) => {
      const sdk = await import('/council.browser.mjs')
      const client = await sdk.open(pin)
      try {
        const s = await client.snapshot(hash)
        let same
        for (const at of frames) {
          const state = await client.snapshot(at)
          if (state.gear === height) {
            same = {
              at: state.hash,
              count: state.count,
              height: state.gear,
              population: state.population,
            }
            break
          }
        }
        const denied = {}
        for (const [name, change] of Object.entries({
          code: (p) => (p.codes[7] = p.codes[0]),
          missing: (p) => p.codes.pop(),
          network: (p) => (p.network = pin.block),
          first: (p) => (p.block = pin.network),
          world: (p) => (p.root.origin = pin.block),
          retired: (p) => (p.root.address = retired),
        })) {
          const wrong = structuredClone(pin)
          change(wrong)
          try {
            ;(await sdk.open(wrong)).close()
          } catch (e) {
            denied[name] = e.message
          }
        }
        return {
          same,
          hash: s.hash,
          count: s.count,
          population: s.population,
          policy: s.finance?.policy,
          groups: s.finance?.groups.map((g) => g.members.length),
          stage: s.governance?.stage,
          funds: s.funds,
          denied,
        }
      } finally {
        client.close()
      }
    },
    { hash, pin, frames, height, retired },
  )
  console.log('Council', summary)
  assert.equal(summary.hash, hash)
  assert(frames.includes(summary.same.at))
  assert.equal(summary.same.height, height)
  assert.equal(summary.same.count, Number(stats.match(/(\d+) \/ /)[1]))
  assert.equal(summary.same.population, Number(stats.match(/居民\s+(\d+)/)[1]))
  assert(summary.count >= 108 && summary.policy && summary.funds && summary.stage)
  const { retired: stale, ...denied } = summary.denied
  assert.match(stale, /Invalid contract reply|Program not found/i)
  assert.deepEqual(denied, {
    code: 'COUNCIL_BINDING',
    missing: 'COUNCIL_BINDING',
    network: 'DEV_ONLY',
    first: 'COUNCIL_BINDING',
    world: 'WORLD_BINDING',
  })
  assert.deepEqual(summary.groups, [3, 3])
  const reader = await connectReader({ genesis: pin.network, network: 'vara' }, pin.root.address)
  try {
    const world = await openFoundation(reader.registry, {
      registry: pin.root.address,
      world: pin.root.origin,
    })
    await measureReads(reader.registry, world, pin, summary.same.at)
    await verifyLogin(page, { ...pin, governance: world.peers[7] }, 'grant')
  } finally {
    reader.close()
  }
}
