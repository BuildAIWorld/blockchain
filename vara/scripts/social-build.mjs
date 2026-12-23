// Build and pin-check only the optional neighborhood ledger. Keep the v26 release intact.
import { execFileSync } from 'node:child_process'
import { readFileSync, existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { blake2AsHex } from '@polkadot/util-crypto'
import { neighborhoodCode } from '../dist/neighborhood.js'

const cwd = resolve('contracts/legacy/genesis')
if (process.env.CARGO_TARGET_DIR)
  throw Error('Use the per-contract target for the isolated social profile')
const local = resolve('.local/cargo')
const env = { ...process.env }
if (existsSync(local + '/bin/cargo')) {
  env.CARGO_HOME = local
  env.RUSTUP_HOME = resolve('.local/rustup')
  env.PATH = local + '/bin:' + env.PATH
}
function cargo(cmd, ...args) {
  return execFileSync('cargo', [cmd, '--locked', '--features', 'social', ...args], {
    cwd,
    env,
    stdio: ['ignore', 'pipe', 'inherit'],
  })
}
process.stdout.write(cargo('test'))
assert.equal(
  cargo('run', '--example', 'headers', '--', '--social').toString(),
  readFileSync('sdk/neighborhoodHeaders.ts', 'utf8'),
)
assert.equal(
  cargo('run', '--example', 'headers').toString(),
  readFileSync('sdk/genesisHeaders.ts', 'utf8'),
)
// Suppress compiled-in panic paths and Debug strings for this crate only, not checks.
env.RUSTC_BOOTSTRAP = 'world_genesis'
cargo(
  'rustc',
  '--lib',
  '--profile',
  'social',
  '--target',
  'wasm32v1-none',
  '--',
  '-Zlocation-detail=none',
  '-Zfmt-debug=none',
)
const base = resolve(cwd, 'target/wasm32v1-none/social/world_genesis')
function opt(input, out, ...args) {
  execFileSync(
    process.execPath,
    [
      fileURLToPath(import.meta.resolve('binaryen/bin/wasm-opt')),
      ...args,
      '--enable-bulk-memory',
      '--enable-sign-ext',
      base + input,
      '-o',
      base + out,
    ],
    { stdio: 'inherit' },
  )
}
opt('.wasm', '.small.wasm', '-Oz', '--converge')
opt('.small.wasm', '.opt.wasm', '--flatten', '--rereloop', '-Oz')
const code = readFileSync(base + '.opt.wasm')
assert.equal(blake2AsHex(code), neighborhoodCode, 'Unexpected neighborhood build')
console.log('Neighborhood', code.length, neighborhoodCode)

const messageRoot = resolve('contracts/message')
const messageCargo = (...args) =>
  execFileSync('cargo', args, {
    cwd: messageRoot,
    env: { ...env, RUSTC_BOOTSTRAP: '' },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
process.stdout.write(messageCargo('test', '--locked'))
assert.equal(
  messageCargo('run', '--locked', '--example', 'headers').toString(),
  readFileSync('sdk/messageHeaders.ts', 'utf8'),
)
const { presenceRequest } = await import('../dist/messageHeaders.js')
const { neighborhoodHeaders } = await import('../dist/neighborhoodHeaders.js')
assert.equal(presenceRequest, neighborhoodHeaders.Presence)
messageCargo('build', '--locked', '--release', '--target', 'wasm32v1-none')
const bytes = readFileSync(messageRoot + '/target/wasm32v1-none/release/world_message.wasm')
const { messageCode } = await import('../dist/neighborhood.js')
assert.equal(blake2AsHex(bytes), messageCode, 'Unexpected Message build')
console.log('Message', bytes.length, messageCode)
