// Stage an allowlisted package separately from the private tools workspace.
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync, copyFileSync, mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { build } from 'esbuild'
import { deployedCode } from '../dist/foundationHeaders.js'
import reviewed from './foundation-contracts.json' with { type: 'json' }
import manifest from '../package.json' with { type: 'json' }
import './sdk-bindings.mjs'

assert.equal(JSON.stringify(deployedCode), JSON.stringify(reviewed))
mkdirSync('.local', { recursive: true })
const out = mkdtempSync('.local/public-vara-')
const entries = { game: 'foundationWallet', council: 'publicCouncil', node: 'publicNode' }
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
for (const [entry, source] of Object.entries(entries)) {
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
  writeFileSync(join(out, entry + '.js'), code)
  declarations(source)
  exports['./' + entry] = { types: './types/' + source + '.d.ts', import: './' + entry + '.js' }
}
copyFileSync('../LICENSE', join(out, 'LICENSE'))
copyFileSync('sdk/PUBLIC.md', join(out, 'README.md'))
writeFileSync(
  join(out, 'package.json'),
  JSON.stringify(
    {
      name: manifest.name,
      version: '1.0.0',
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
