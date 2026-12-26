// Exercise the two local previews against one approved, read-only DEV binding.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { chromium } from 'playwright-core'
import { setTimeout as wait } from 'node:timers/promises'
import { encodeAddress } from '@polkadot/util-crypto'
import { connectReader } from '../dist/transactions.js'
import { formatVara, openFoundationGame } from '../dist/wallet.js'
import { selector } from '../dist/foundation.js'
import { reviewedDeployment } from './sdk-pins.mjs'

const pin = reviewedDeployment()
const world = { first: pin.block, registry: pin.root.address, world: pin.root.origin }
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
]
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
  const [web, council] = live
    ? ['http://127.0.0.1:4177', 'http://127.0.0.1:4178']
    : await Promise.all(builds.map(serve))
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
    '0xd43593c715fdd31c61141abd04a99fd6822c8558854ccde39a5684e7a56da27d',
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
  await checkCouncil(council)
  assert.deepEqual(errors, [])
} catch (error) {
  console.error((await page?.locator('body').innerText())?.slice(-1250))
  throw error
} finally {
  for (const child of servers) child.kill()
  await browser.close()
}

async function checkCouncil(council) {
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
  assert.equal(await page.locator('.wallet:enabled').count(), 0)
  console.log('Council verified a fixed snapshot and returned to read-only DEV', hash)
}
