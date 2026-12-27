// Metadata is emitted in service order by contracts/shared/headers.rs. Selectors alone
// do not identify the numeric reply route. Pin both at build time.
import assert from 'node:assert/strict'
import reviewed from './foundation-contracts-v31.json' with { type: 'json' }
import { buildPrograms } from './foundation-build.mjs'

export function metadata(builds) {
  const programs = []
  for (const [i, { pkg, headers, codeId, bytes }] of builds) {
    assert.equal(i, programs.length)
    const services = [...new Set(Object.keys(headers).map((k) => k.split('.')[0]))]
    assert.equal(services[0], 'Program', 'Reviewed Wasm service order changed')
    programs.push({ pkg, codeId, bytes, services, headers })
  }
  assert.equal(programs.length, 11)
  return programs
}
export function checkMetadata(builds) {
  const actual = metadata(builds)
  assert.deepEqual(actual, reviewed, 'Reviewed Wasm, route or ABI changed')
  // The world commitment hashes ordered header entries, including method order.
  for (const [role, program] of actual.entries())
    assert.deepEqual(
      Object.keys(program.headers),
      Object.keys(reviewed[role].headers),
      'Reviewed Wasm method order changed',
    )
}
if (import.meta.main) {
  const args = process.argv.slice(2)
  assert(args.length === 0 || (args.length === 1 && args[0] === '--candidate'))
  const builds = buildPrograms()
  if (args.length) console.log(JSON.stringify(metadata(builds), null, 2))
  else checkMetadata(builds)
}
