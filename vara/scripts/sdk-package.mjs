// Stage an allowlisted package separately from the private tools workspace.
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync, copyFileSync, mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { build } from 'esbuild'
import { deployedCode } from '../dist/foundationHeaders.js'
import reviewed from './foundation-contracts-v45.json' with { type: 'json' }
import manifest from '../package.json' with { type: 'json' }
import './sdk-bindings.mjs'
import { reviewedDeployment, source as release } from './sdk-pins.mjs'
import { directCondition } from '../dist/networks.js'

const pin = reviewedDeployment()

assert.equal(JSON.stringify(deployedCode), JSON.stringify(reviewed))
mkdirSync('.local', { recursive: true })
const out = mkdtempSync('.local/public-vara-')
const entries = {
  game: 'foundationWallet',
  council: 'publicCouncil',
  node: 'publicNode',
  networks: 'networks',
}
const types = join(out, 'types')
mkdirSync(types)
const emitted = new Set()
function declarations(name) {
  if (emitted.has(name)) return
  assert(/^[a-zA-Z0-9]+$/.test(name))
  emitted.add(name)
  // Supply the lookup types referenced by ApiPromise without importing them at runtime.
  const augment = name === 'registry' ? "import '@polkadot/api-augment'\n" : ''
  const source = augment + readFileSync('dist/' + name + '.d.ts', 'utf8')
  for (const match of source.matchAll(/['"]\.\/([a-zA-Z0-9]+)\.js['"]/g)) declarations(match[1])
  writeFileSync(join(types, name + '.d.ts'), source)
}
const exports = {}
async function bundle(entry, source, direct) {
  const result = await build({
    entryPoints: ['dist/' + source + '.js'],
    bundle: true,
    platform: entry === 'node' ? 'node' : 'browser',
    target: 'es2023',
    format: 'esm',
    packages: 'external',
    metafile: true,
    write: false,
    plugins: [
      {
        name: 'exclude-legacy-world',
        setup(b) {
          if (direct)
            b.onLoad({ filter: /\/networkBinding\.js$/ }, () => ({
              contents:
                'export const revision = ' +
                release.revision +
                '; export function deployment() { return ' +
                JSON.stringify(pin) +
                ' }',
            }))
          b.onLoad({ filter: /\/genesisDeployment\.js$/ }, () => ({
            contents:
              'export const wildernessProgram = undefined, projectAccount = undefined, worldOrigin = undefined, deploymentVersion = undefined, registryPin = undefined, moduleCodes = []',
          }))
        },
      },
    ],
    minifySyntax: true,
    legalComments: 'eof',
  })
  const code = result.outputFiles[0].text
  for (const file of ['game-dev-v29.json', 'game-dev-v30.json', 'game-dev-v30-solo.json', 'game-dev-v31-solo.json', 'game-dev-v32-solo.json', 'game-dev-v37-solo.json', 'game-dev-v38-solo.json', 'game-dev-v42-solo.json', 'game-dev-v43-solo.json', 'game-dev-v44-solo.json']) {
    const old = JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8')).root
    assert(!code.includes(old.address) && !code.includes(old.origin), 'Retired world in ' + entry)
  }
  const inputs = Object.entries(Object.values(result.metafile.outputs)[0].inputs)
    .filter(([, v]) => v.bytesInOutput)
    .map(([name]) => name)
  const forbidden =
    entry === 'game'
      ? /council/i
      : entry === 'node'
        ? /wallet|foundationGame|council/i
        : /foundationGame|foundationWallet/
  assert(
    !inputs.some((name) => forbidden.test(name)),
    JSON.stringify(inputs.filter((name) => forbidden.test(name))),
  )
  for (const file of ['deployment', 'genesisDeployment']) {
    for (const id of readFileSync('sdk/' + file + '.ts', 'utf8').match(/0x[0-9a-f]{64}/g) ?? [])
      assert(!code.includes(id), file + ' in ' + entry)
  }
  for (const id of [pin.block, pin.root.origin, pin.root.address])
    assert.equal(code.includes(id), direct, 'Unexpected binding for ' + entry)
  assert(!/__foundationWorld|__councilRehearsal|127\.0\.0\.1:1994[56]/.test(code))
  if (entry === 'networks') assert(inputs.every((path) => /\/(config|networks)\.js$/.test(path)))
  const file = entry + (direct ? '.dev' : '') + '.js'
  writeFileSync(join(out, file), code)
  return './' + file
}
for (const [entry, source] of Object.entries(entries)) {
  declarations(source)
  const conditions = { types: './types/' + source + '.d.ts' }
  if (entry === 'game' || entry === 'council')
    conditions[directCondition('dev')] = await bundle(entry, source, true)
  conditions.import = await bundle(entry, source, false)
  exports['./' + entry] = conditions
}
copyFileSync('../LICENSE', join(out, 'LICENSE'))
copyFileSync('sdk/PUBLIC.md', join(out, 'README.md'))
writeFileSync(
  join(out, 'package.json'),
  JSON.stringify(
    {
      name: manifest.name,
      version: '11.0.0',
      deployment: release,
      description: 'Vara game, council and node clients for My AI World',
      type: 'module',
      license: 'GPL-3.0-or-later WITH Classpath-exception-2.0',
      sideEffects: false,
      repository: {
        type: 'git',
        url: 'git+https://github.com/BuildAIWorld/blockchain.git',
        directory: 'vara',
      },
      exports,
      dependencies: {
        ...manifest.dependencies,
        '@polkadot/api-augment': manifest.dependencies['@polkadot/api'],
      },
      publishConfig: { access: 'public' },
    },
    null,
    2,
  ) + '\n',
)
console.log(out)
