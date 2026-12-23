import { verifyAbi } from './abi.mjs'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

if (process.argv.includes('--legacy'))
  throw Error('Legacy DEV import was removed. Build --genesis instead.')
if (process.env.CARGO_TARGET_DIR)
  process.env.CARGO_TARGET_DIR = resolve(process.env.CARGO_TARGET_DIR)
const local = resolve('.local/cargo')
if (existsSync(local + '/bin/cargo')) {
  process.env.CARGO_HOME = local
  process.env.RUSTUP_HOME = resolve('.local/rustup')
  process.env.PATH = local + '/bin:' + process.env.PATH
}
function cargo(cwd, ...args) {
  return execFileSync('cargo', [...args, '--locked'], {
    cwd,
    stdio: ['ignore', 'pipe', 'inherit'],
  })
}
const outputs = new Map()
for (const [cwd, filename] of [
  ['contracts/legacy/world-registry-v26', 'worldRegistryHeaders'],
  ['contracts/voting-bond', 'bondHeaders'],
  ['contracts/workshop', 'workshopHeaders'],
  ['contracts/legacy/birth', 'birthHeaders'],
  ['contracts/legacy/genesis', 'genesisHeaders'],
  ['contracts/legacy/passport', 'headers'],
  ['contracts/land', 'landHeaders'],
  ['contracts/legacy/gather', 'gatherHeaders'],
]) {
  if (
    process.argv.includes('--genesis') &&
    ![
      'worldRegistryHeaders',
      'birthHeaders',
      'genesisHeaders',
      'workshopHeaders',
      'bondHeaders',
    ].includes(filename)
  )
    continue
  process.stdout.write(cargo(cwd, 'test'))
  cargo(cwd, 'build', '--release', '--target', 'wasm32v1-none')
  if (filename === 'genesisHeaders') {
    const profiles = ['release']
    if (process.argv.includes('--lifecycle')) profiles.push('rehearsal', 'workshop')
    for (const profile of profiles.slice(1))
      cargo(cwd, 'build', '--profile', profile, '--features', profile, '--target', 'wasm32v1-none')
    // Keep the instrumented program within the Gear code size limit.
    const optimizer = fileURLToPath(import.meta.resolve('binaryen/bin/wasm-opt'))
    for (const profile of profiles) {
      const base = resolve(
        process.env.CARGO_TARGET_DIR || cwd + '/target',
        'wasm32v1-none',
        profile,
        'world_genesis',
      )
      execFileSync(process.execPath, [
        optimizer,
        '-Oz',
        // The lifecycle rehearsal also carries archive logic. Iterate
        // size optimization to fit the instrumented DEV runtime limit.
        ...(profile === 'rehearsal' ? ['--converge'] : []),
        '--enable-bulk-memory',
        '--enable-sign-ext',
        base + '.wasm',
        '-o',
        base + '.opt.wasm',
      ])
    }
  }
  // This command verifies the archived ABI only. The current registry uses
  // the normal headers example through foundation-build.
  const example = filename === 'worldRegistryHeaders' ? 'legacy' : 'headers'
  const headers = cargo(cwd, 'run', '--example', example).toString()
  verifyAbi(filename, headers)
  outputs.set('sdk/' + filename + '.ts', headers)
}
if (process.argv.includes('--check')) {
  for (const [file, headers] of outputs)
    assert.equal(readFileSync(file, 'utf8'), headers, 'Stale generated headers: ' + file)
} else {
  for (const [file, headers] of outputs) writeFileSync(file, headers)
}
