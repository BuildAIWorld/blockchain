// Test-only injected wallet bridge. It can sign only the dedicated DEV login challenge.
// Transaction requests always simulate an explicit refusal, never submit an extrinsic.
import { chromium } from 'playwright-core'
import { Keyring } from '@polkadot/api'
import { hexToU8a, u8aToHex } from '@polkadot/util'
import { cryptoWaitReady } from '@polkadot/util-crypto'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { VARA_LOCAL } from '../dist/config.js'
export async function verifyLogin(page, pin, action = 'pay') {
  await cryptoWaitReady()
  const keyring = new Keyring({ type: 'sr25519' })
  const alice = keyring.addFromUri('//Alice')
  const bob = keyring.addFromUri('//Bob')
  const url = 'http://127.0.0.1:4178'

  page.setDefaultTimeout(10000)
  let requests = 0,
    signs = 0
  await page.exposeFunction('loginProof', ({ data, address }) => {
    const bytes = hexToU8a(data)
    const fields = new TextDecoder().decode(bytes).split('\n')
    assert.equal(address, alice.address)
    assert.deepEqual(fields.slice(0, 5), [
      'My AI World Council DEV login only',
      url,
      VARA_LOCAL,
      pin.root.origin,
      address,
    ])
    assert.equal(fields.length, 7)
    assert.match(fields[5], /^0x[a-f0-9]{64}$/)
    assert.ok(Date.parse(fields[6]) > Date.now())
    signs++
    return { id: signs, signature: u8aToHex(alice.sign(bytes)) }
  })
  await page.exposeFunction('requestAccounts', () => {
    requests++
  })
  await page.addInitScript(
    ({ first, second }) => {
      let address = first,
        notify
      window.switchTestAccount = () => {
        address = second
        notify([{ address }])
      }
      window.injectedWeb3 = {
        rehearsal: {
          enable: async () => {
            await window.requestAccounts()
            return {
              accounts: {
                get: async () => [{ address }],
                subscribe: (callback) => {
                  notify = callback
                  return () => {
                    notify = null
                  }
                },
              },
              signer: {
                signRaw: window.loginProof,
                signPayload: async () => {
                  throw Error('DENIED')
                },
              },
            }
          },
        },
      }
    },
    { first: alice.address, second: bob.address },
  )
  if (page.url().startsWith(url)) await page.goto('about:blank')
  await page.goto(url + '/#/project')
  await page.locator('.indicators').waitFor()
  assert.equal(requests, 0)
  await page.locator('.wallet').click()
  await page.getByText('连接钱包 / rehearsal').click()
  await page.getByText('签名登录').click()
  const work = page.locator('.duties')
  await work.getByText('登录有效至').waitFor()
  assert.equal(signs, 1)
  await work.locator('select').first().selectOption(action)
  if (action === 'pay') {
    await work.locator('[name=target]').fill(bob.address)
    await work.locator('[name=value]').fill('0.025')
  }
  await work.getByText('核对操作').click()
  if (action === 'grant') {
    await work.locator('.sign').waitFor()
    const preview = await work.textContent()
    assert(preview.includes(pin.governance))
    console.log('Governance preview', pin.governance)
  }
  await work.locator('.sign').click()
  await work.getByText(/未提交/).waitFor()
  await work.getByText('核对操作').click()
  await work.locator('.sign').waitFor()
  await page.evaluate(() => window.switchTestAccount())
  assert.equal(await work.locator('.sign').count(), 0)
  await work.getByText('签名登录').waitFor()
  assert.equal(requests, 1)
  console.log('PASS public reads without wallet, DEV login proof, preview, refusal, account switch')
}
if (import.meta.main) {
  const browser = await chromium.launch({ channel: 'chrome' })
  try {
    await verifyLogin(
      await browser.newPage({ locale: 'zh-CN' }),
      JSON.parse(readFileSync('.local/council.json')),
    )
  } finally {
    await browser.close()
  }
}
