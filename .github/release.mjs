// Run only in the unprivileged build or verification job.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { appendFileSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const [mode, tag, expected] = process.argv.slice(2)
const repo = 'BuildAIWorld/blockchain'
assert.equal(process.env.GITHUB_REPOSITORY, repo)
const match = /^(vara-sdk)-v((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*))$/.exec(tag)
assert(match, 'Invalid release tag')
const name = '@myaiworld/' + 'vara'
const version = match[2]
const spec = name + '@' + version
const dir = mkdtempSync(join(tmpdir(), 'npm-check-'))
const npm = (...args) => execFileSync('npm', args, { cwd: dir, encoding: 'utf8' })
const hash = (file) => 'sha512-' + createHash('sha512').update(readFileSync(file)).digest('base64')
const digest = (id) => npm('view', id, 'dist.integrity', '--prefer-online').trim()

function inspect(archive) {
  const { files } = archive
  const listed = new Set(files.map(({ path }) => path))
  for (const path of listed)
    assert(/^(?:LICENSE|README\.md|package\.json|(?:council|game|node)\.js|types\/[a-zA-Z0-9]+\.d\.ts)$/.test(path), 'Unexpected file ' + path)
  for (const file of ['LICENSE', 'README.md', 'package.json']) assert(listed.has(file))
  const manifest = JSON.parse(execFileSync('tar', ['-xOf', join(dir, archive.filename), 'package/package.json']))
  assert.equal(manifest.name, name)
  assert.equal(manifest.version, version)
  assert.equal(manifest.repository.url, 'git+https://github.com/' + repo + '.git')
  assert.equal(manifest.repository.directory, 'vara')
  assert(!manifest.private && manifest.license === 'GPL-3.0-or-later WITH Classpath-exception-2.0')
  assert.equal(manifest.publishConfig.access, 'public')
  assert.equal(manifest.publishConfig.registry ?? 'https://registry.npmjs.org/', 'https://registry.npmjs.org/')
  assert.deepEqual(manifest.scripts ?? {}, {})
  assert.deepEqual(Object.keys(manifest.exports).sort(), ['./council', './game', './node'])
  for (const entry of Object.values(manifest.exports)) {
    assert(listed.has(entry.types.slice(2)))
    assert(listed.has(entry.import.slice(2)))
  }
  if (name !== '@myaiworld/protocol') {
    const dependency = manifest.dependencies['@myaiworld/protocol']
    assert(/^\d+\.\d+\.\d+$/.test(dependency))
    assert(digest('@myaiworld/protocol@' + dependency).startsWith('sha512-'))
  }
}

function consume(source, integrity) {
  writeFileSync(join(dir, 'package.json'), '{"private":true,"type":"module"}')
  npm('install', '--ignore-scripts', '--no-audit', '--no-fund', '--save-exact', source)
  const lock = JSON.parse(readFileSync(join(dir, 'package-lock.json'))).packages
  assert.equal(lock['node_modules/' + name].version, version)
  assert.equal(lock['node_modules/' + name].integrity, integrity)
  const dep = lock['node_modules/' + name].dependencies?.['@myaiworld/protocol']
  if (dep) {
    const installed = lock['node_modules/@myaiworld/protocol']
    assert.equal(installed.version, dep)
    assert.equal(installed.integrity, digest('@myaiworld/protocol@' + dep))
  }
  const sample = [
    "import { varaConfig, validateDeployment } from '@myaiworld/vara/node'",
    "import type * as Game from '@myaiworld/vara/game'",
    "import type * as Council from '@myaiworld/vara/council'",
    "if (typeof varaConfig !== 'function' || typeof validateDeployment !== 'function') throw Error()",
  ].join('\n')
  writeFileSync(join(dir, 'sample.mts'), sample)
  execFileSync(process.execPath, ['sample.mts'], { cwd: dir, stdio: 'inherit' })
  execFileSync(process.execPath, [fileURLToPath(import.meta.resolve('typescript/bin/tsc')),
    '--strict', '--noEmit', '--module', 'NodeNext', '--target', 'ES2023', 'sample.mts'],
    { cwd: dir, stdio: 'inherit' })
}

try {
  if (mode === 'verify') {
    assert.equal(digest(spec), expected)
    consume(spec, expected)
    console.log('Verified registry install', spec, expected)
  } else {
    assert.equal(mode, 'pack')
    const stage = execFileSync(process.execPath, ['scripts/sdk-package.mjs'], { cwd: 'vara', encoding: 'utf8' })
    const source = join('vara', stage.trim())
    const [archive] = JSON.parse(execFileSync('npm', [
      'pack', '--json', '--ignore-scripts', '--pack-destination', dir,
    ], { cwd: source, encoding: 'utf8' }))
    inspect(archive)
    const file = join(dir, archive.filename)
    const integrity = hash(file)
    assert.equal(archive.integrity, integrity)
    consume(file, integrity)
    assert.equal(hash(file), integrity)
    renameSync(file, join(dir, 'release.tgz'))
    if (process.env.GITHUB_OUTPUT) {
      appendFileSync(process.env.GITHUB_OUTPUT,
        'archive=' + join(dir, 'release.tgz') + '\nspec=' + spec + '\nintegrity=' + integrity + '\n')
    }
    console.log('Checked', spec, integrity)
  }
} finally {
  if (mode !== 'pack' || !process.env.GITHUB_OUTPUT) rmSync(dir, { recursive: true, force: true })
}
