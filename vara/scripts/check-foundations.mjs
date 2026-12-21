// Read-only comparison against the reviewed DEV build. No upload, signing or
// regeneration. CARGO_TARGET_DIR may point to a shared, clean build directory.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { blake2AsHex } from '@polkadot/util-crypto'
import { lock } from './abi-snapshot.mjs'
import candidate from './foundations.json' with { type: 'json' }

export function checkLock(bytes = readFileSync(lock)) {
  assert.equal(
    createHash('sha256').update(bytes).digest('hex'),
    candidate.abiSha256,
    'ABI lock differs from DEV baseline',
  )
}

export function checkProgram(bytes, { file, code, bytes: length }) {
  assert.equal(bytes.length, length, file + ' size mismatch')
  assert.equal(blake2AsHex(bytes), code, file + ' code mismatch')
}

if (import.meta.main ?? process.argv[1] === import.meta.filename) {
  checkLock()
  console.log(
    'DEV ABI v%d, deployment %d, schema %d',
    candidate.snapshot,
    candidate.deployment,
    candidate.schema,
  )
  for (const [dir, artifact] of Object.entries(candidate.programs)) {
    const target =
      process.env.CARGO_TARGET_DIR || resolve(import.meta.dirname, '../contracts', dir, 'target')
    const file = resolve(target, 'wasm32v1-none', 'release', artifact.file)
    checkProgram(readFileSync(file), artifact)
    console.log(artifact.file, artifact.bytes, artifact.code)
  }
}
