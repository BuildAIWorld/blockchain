// Emit only the browser API and public pins, never the node tools or signing identities.
import { build } from 'esbuild'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { validatePin } from '../dist/councilRead.js'
import candidate from './foundations.json' with { type: 'json' }
import assert from 'node:assert/strict'
const worlds = ['.local/council.json', '.local/council-extra.json']
  .filter((f) => existsSync(f))
  .map((f) => JSON.parse(readFileSync(f, 'utf8')))
assert(worlds.length)
assert.equal(new Set(worlds.map((w) => w.block)).size, 1)
assert.equal(new Set(worlds.map((w) => w.root.origin)).size, worlds.length)
for (const pin of worlds) {
  validatePin(pin)
  const p = candidate.programs
  assert.deepEqual(
    [pin.root.code, ...pin.codes, pin.workshopCode, pin.root.charter.bond[1]],
    [p['world-registry'], p.genesis, p.birth, p.workshop, p['voting-bond']].map((row) => row.code),
  )
}
await build({
  entryPoints: ['dist/council.js'],
  bundle: true,
  platform: 'browser',
  target: 'es2023',
  format: 'esm',
  outfile: 'dist/council.browser.mjs',
  minify: true,
  legalComments: 'eof',
  define: { 'process.env.NODE_ENV': '"production"' },
})
writeFileSync(
  'dist/council.worlds.json',
  JSON.stringify(worlds, [
    'network',
    'block',
    'abi',
    'deployment',
    'root',
    'address',
    'code',
    'origin',
    'project',
    'charter',
    'founder',
    'committee',
    'bond',
    'codes',
    'birth',
    'control',
    'pure',
    'creator',
    'index',
    'manifest',
    'workshopCode',
    'groups',
  ]),
)
