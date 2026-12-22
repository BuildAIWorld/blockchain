// Independent builds, a common dependency cache, no deployment side effects.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { blake2AsHex } from '@polkadot/util-crypto'

export const programs = [
  ['world-registry', 'examples/foundation', 'directory', ['--example', 'foundation']],
  ['environment', 'environment'],
  ['catalog', 'catalog'],
  null,
  ['world', 'map', 'map'],
]
export function buildPrograms(target = resolve('contracts/target')) {
  const env = {
    ...process.env,
    CARGO_TARGET_DIR: target,
    CARGO_HOME: resolve('.local/cargo'),
    RUSTUP_HOME: resolve('.local/rustup'),
    PATH: resolve('.local/cargo/bin') + ':' + process.env.PATH,
    CARGO_NET_OFFLINE: 'true',
  }
  const builds = new Map()
  for (const [role, program] of programs.entries()) {
    if (!program) continue
    const [pkg, file, example = 'headers', flags = []] = program
    const cargo = (cmd, ...args) =>
      execFileSync('cargo', [cmd, '--locked', ...args], {
        cwd: 'contracts/' + pkg,
        env,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'inherit'],
      })
    cargo('test', ...(flags.length ? flags : ['--lib']))
    cargo('build', ...flags, '--release', '--target', 'wasm32v1-none')
    const code = readFileSync(
      resolve(target, 'wasm32v1-none/release', (flags.length ? file : 'world_' + file) + '.wasm'),
    )
    const rows = cargo('run', '--example', example)
      .trim()
      .split(/\r?\n/)
      .map((line) => line.split(' '))
    const headers = Object.fromEntries(rows)
    assert.equal(rows.length, Object.keys(headers).length)
    assert(headers['Program.New'])
    assert(rows.every(([key, value]) => key && /^0x[0-9a-f]{32}$/.test(value)))
    assert(code.length <= 220000, pkg + ' exceeds raw size budget')
    if (role !== 0)
      assert.equal(headers['Registration.Grant'], '0x474d01104f9b373dd51692a002000000')
    else assert.equal(headers['Directory.Attest'], '0x474d0110ab994d54a0d5420e01000000')
    builds.set(role, { role, pkg, code, headers, codeId: blake2AsHex(code), bytes: code.length })
  }
  return builds
}
if (import.meta.main)
  for (const { pkg, codeId, bytes } of buildPrograms().values()) console.log(pkg, codeId, bytes)
