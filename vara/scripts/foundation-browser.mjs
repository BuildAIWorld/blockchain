// Only published JS entry points and public pins enter local browser builds.
import { build } from 'esbuild'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { VARA_LOCAL } from '../dist/config.js'
import { deployedCode } from '../dist/foundationHeaders.js'
export async function browserBundles(directory = 'dist') {
  const world = JSON.parse(readFileSync(directory + '/foundation.world.json', 'utf8'))
  const council = JSON.parse(readFileSync(directory + '/foundation.council.json', 'utf8'))
  const gameOnly = Object.hasOwn(world, 'game')
  assert(Array.isArray(council) && council.length === (gameOnly ? 0 : 1))
  const pin = gameOnly ? world.game : council[0]
  assert.equal(Boolean(pin.root.charter), !gameOnly)
  assert.equal(pin.deployment, 29)
  assert.equal(pin.network, VARA_LOCAL)
  assert.equal(pin.root.address, world.registry)
  assert.equal(pin.root.origin, world.world)
  assert.equal(pin.block, world.first)
  assert.equal(pin.abi, 29)
  assert(gameOnly ? pin.codes.length === 7 : [10, 11].includes(pin.codes.length))
  assert.deepEqual(
    pin.codes,
    deployedCode.slice(0, pin.codes.length).map((row) => row.codeId),
  )
  const rehearsal = world.rehearsal === true
  if (rehearsal) assert(!gameOnly && pin.codes.length === 11 && directory !== 'dist')
  for (const target of rehearsal ? ['Council'] : ['Council', 'Wallet']) {
    await build({
      stdin: {
        contents:
          target === 'Council'
            ? "export {open} from './dist/foundationCouncil.js'"
            : "export * from './dist/foundationWallet.js'",
        resolveDir: process.cwd(),
      },
      bundle: true,
      platform: 'browser',
      target: 'es2023',
      format: 'esm',
      outfile: directory + '/foundation.' + target.toLowerCase() + '.mjs',
      minify: true,
      legalComments: 'eof',
      define: {
        __councilRehearsal: JSON.stringify(rehearsal),
        'process.env.NODE_ENV': '"production"',
        __foundationWorld: JSON.stringify(world),
      },
    })
  }
}

if (import.meta.main) await browserBundles()
