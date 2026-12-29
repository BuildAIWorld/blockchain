import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import reviewed from './foundation-contracts-v42-positions.json' with { type: 'json' }

const file = new URL('../sdk/foundationHeaders.ts', import.meta.url)
const source =
  '// Generated from the reviewed contract manifest by scripts/sdk-bindings.mjs.\n' +
  'export const deployedCode = ' +
  JSON.stringify(reviewed, null, 2) +
  ' as const\n'
if (process.argv.length === 3 && process.argv[2] === '--generate') writeFileSync(file, source)
else
  assert.equal(readFileSync(file, 'utf8'), source, 'SDK headers differ from the contract release')
