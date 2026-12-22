// Only published JS entry points and public pins enter local browser builds.
import { build } from 'esbuild'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { VARA_LOCAL } from '../dist/config.js'
import { deployedCode } from '../dist/foundationHeaders.js'
const world = JSON.parse(readFileSync('dist/foundation.world.json', 'utf8'))
const council = JSON.parse(readFileSync('dist/foundation.council.json', 'utf8'))
const gameOnly = Object.hasOwn(world, 'game')
assert(Array.isArray(council) && council.length === (gameOnly ? 0 : 1))
const pin = gameOnly ? world.game : council[0]
assert.equal(Boolean(pin.root.charter), !gameOnly)
assert.equal(pin.deployment, 28)
assert.equal(pin.network, VARA_LOCAL)
assert.equal(pin.root.address, world.registry)
assert.equal(pin.root.origin, world.world)
assert.equal(pin.block, world.first)
assert.equal(pin.abi, 28)
assert.deepEqual(
  pin.codes,
  deployedCode.slice(0, gameOnly ? 7 : 10).map((row) => row.codeId),
)
for (const target of gameOnly ? ['Wallet'] : ['Council', 'Wallet']) {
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
    outfile: 'dist/foundation.' + target.toLowerCase() + '.mjs',
    minify: true,
    legalComments: 'eof',
    define: { 'process.env.NODE_ENV': '"production"', __foundationWorld: JSON.stringify(world) },
  })
}
