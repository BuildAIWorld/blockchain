// Host CPU diagnostic. Build both test executables before taking any timings.
// The Wasm size and ABI gate runs separately in foundation-build.mjs.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { resolve } from 'node:path'

const env = {
  ...process.env,
  RUSTC_BOOTSTRAP: 'world_resident,world_map,world_land,world_governance,world_workshop',
  CARGO_TARGET_DIR: resolve('contracts/target'),
  CARGO_HOME: resolve('.local/cargo'),
  RUSTUP_HOME: resolve('.local/rustup'),
  PATH: resolve('.local/cargo/bin') + ':' + process.env.PATH,
  CARGO_NET_OFFLINE: 'true',
}
function compile(features) {
  const output = execFileSync(
    'cargo',
    ['test', '--locked', '--release', '--lib', '--no-run', '--message-format=json', ...features],
    {
      env,
      cwd: 'contracts/world',
      maxBuffer: 16 * 1024 * 1024,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'inherit'],
    },
  )
  const tests = output
    .trim()
    .split('\n')
    .map((line) => JSON.parse(line))
    .filter((row) => row.reason === 'compiler-artifact' && row.profile.test && row.executable)
  assert.equal(tests.length, 1)
  const executable = tests[0].executable
  execFileSync(executable, ['--test-threads=1'], { stdio: ['ignore', 'ignore', 'inherit'] })
  return executable
}
const executables = [compile([]), compile(['--features', 'district-index'])]
assert.notEqual(...executables)
const sizes = [new Map(), new Map()]
const runs = [new Map(), new Map()]
for (let round = 0; round < 6; round++) {
  for (const index of [round % 2, 1 - (round % 2)]) {
    const log = execFileSync(
      executables[index],
      ['--ignored', '--exact', 'social::tests::crowded_district_cost', '--nocapture'],
      { encoding: 'utf8' },
    )
    const seen = new Set()
    for (const [, size, action, ns] of log.matchAll(
      /^district (32|1024|32768) (local|cross|page|dispersed) median_ns=(\d+) /gm,
    )) {
      const name = size + '-' + action
      assert(!seen.has(name) && Number(ns) > 0)
      seen.add(name)
      if (!runs[index].has(name)) runs[index].set(name, [])
      runs[index].get(name).push(Number(ns))
    }
    assert.equal(seen.size, 12)
    const bytes = [...log.matchAll(/^index (32|1024|32768) (dense|dispersed) scale_bytes=(\d+)$/gm)]
    assert.equal(bytes.length, 6)
    for (const [, size, kind, length] of bytes) {
      const key = size + '-' + kind
      if (round === 0) sizes[index].set(key, Number(length))
      assert.equal(sizes[index].get(key), Number(length))
    }
    assert.equal(sizes[index].size, 6)
  }
}
function summarize(values) {
  assert.equal(values.length, 6)
  const sorted = values.toSorted((a, b) => a - b)
  return { values, medianNs: (sorted[2] + sorted[3]) / 2 }
}
const result = [...runs[0]].map(([name, values]) => ({
  name,
  standard: summarize(values),
  indexed: summarize(runs[1].get(name)),
}))
const scaleBytes = [...sizes[0]].map(([name, standard]) => ({
  name,
  standard,
  indexed: sizes[1].get(name),
}))
console.log(JSON.stringify({ timings: result, scaleBytes }, null, 2))
