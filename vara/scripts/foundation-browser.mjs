// Only published JS entry points and public pins enter local browser builds.
import { build } from 'esbuild'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { VARA_LOCAL } from '../dist/config.js'
import { deployedCode } from '../dist/foundationHeaders.js'
const world = JSON.parse(readFileSync('dist/foundation.world.json', 'utf8'))
const [pin] = JSON.parse(readFileSync('dist/foundation.council.json', 'utf8'))
assert.equal(pin.network, VARA_LOCAL)
assert.equal(pin.root.address, world.registry)
assert.equal(pin.root.origin, world.world)
assert.equal(pin.block, world.first)
assert.equal(pin.abi, 27)
assert.deepEqual(
  pin.codes,
  deployedCode.map((row) => row.codeId),
)
for (const target of ['Council', 'Wallet']) {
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
