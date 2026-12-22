// Independent builds, a common dependency cache, no deployment side effects.
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, realpathSync } from 'node:fs'
import { resolve } from 'node:path'
import { blake2AsHex } from '@polkadot/util-crypto'
import { rawSize } from './budget.mjs'

export const programs = [
  ['world-registry', 'examples/foundation', 'headers', ['--example', 'foundation']],
  ['environment', 'environment'],
  ['catalog', 'catalog'],
  ['resident', 'resident', 'people'],
  ['world', 'map', 'map'],
  ['land', 'land'],
  ['message', 'message'],
  ['governance', 'governance'],
  ['voting-bond', 'voting_bond'],
  ['workshop', 'workshop'],
]
export function buildPrograms(
  target = resolve('contracts/target'),
  { metering = false, colocated = false, district = false } = {},
) {
  assert(!colocated || metering)
  assert(!district || !metering)
  const env = {
    ...process.env,
    CARGO_TARGET_DIR: target,
    // Rust embeds dependency paths in Wasm. A checkout-local symlink must
    // identify the same offline cache as the original release build.
    CARGO_HOME: realpathSync('.local/cargo'),
    RUSTUP_HOME: resolve('.local/rustup'),
    PATH: resolve('.local/cargo/bin') + ':' + process.env.PATH,
    CARGO_NET_OFFLINE: 'true',
  }
  const builds = new Map()
  const wasmOpt = fileURLToPath(import.meta.resolve('binaryen/bin/wasm-opt'))
  const optimize = (source, out, ...passes) =>
    execFileSync(process.execPath, [
      wasmOpt,
      ...passes,
      '--enable-bulk-memory',
      '--enable-sign-ext',
      source,
      '-o',
      out,
    ])
  env.RUSTC_BOOTSTRAP = 'world_resident,world_map,world_land,world_governance,world_workshop'
  for (const [role, program] of programs.entries()) {
    if (!program || (district && role !== 4)) continue
    const [pkg, file, example = 'headers', flags = []] = program
    const cargo = (cmd, ...args) =>
      execFileSync('cargo', [cmd, '--locked', ...args], {
        cwd: 'contracts/' + pkg,
        env,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'inherit'],
      })
    const linked = colocated && (role === 3 || role === 4)
    const probe = linked || (metering && (role === 4 || role === 5))
    const features = district
      ? ['--features', 'district-index']
      : probe
        ? ['--features', linked ? 'colocated' : 'metering']
        : []
    cargo('test', ...features, ...(flags.length ? flags : ['--lib']))
    const base = resolve(target, 'wasm32v1-none/release', flags.length ? file : 'world_' + file)
    const output = district ? base + '.district' : base
    const large = [3, 4, 5, 7, 9].includes(role)
    if (large) {
      cargo(
        'rustc',
        ...features,
        '--release',
        '--lib',
        '--target',
        'wasm32v1-none',
        '--',
        '-Zlocation-detail=none',
        '-Zfmt-debug=none',
      )
      optimize(base + '.wasm', output + '.small.wasm', '-Oz', '--converge')
      optimize(output + '.small.wasm', output + '.opt.wasm', '--flatten', '--rereloop', '-Oz')
    } else cargo('build', ...flags, '--release', '--target', 'wasm32v1-none')
    const code = readFileSync(output + (large ? '.opt.wasm' : '.wasm'))
    const rows = cargo('run', ...features, '--example', example)
      .trim()
      .split(/\r?\n/)
      .map((line) => line.split(' '))
    const headers = Object.fromEntries(rows)
    assert.equal(rows.length, Object.keys(headers).length)
    assert(headers['Program.New'])
    assert(rows.every(([key, value]) => key && /^0x[0-9a-f]{32}$/.test(value)))
    const comparison = rawSize(code.length)
    if (comparison.warning) console.warn(pkg, 'raw Wasm bytes (advisory)', code.length, comparison)
    if (role !== 0)
      assert.equal(headers['Registration.Grant'], '0x474d01104f9b373dd51692a002000000')
    else assert.equal(headers['Directory.Attest'], '0x474d0110ab994d54a0d5420e01000000')
    builds.set(role, {
      role,
      pkg,
      code,
      headers,
      probe,
      districtProbe: district,
      codeId: blake2AsHex(code),
      bytes: code.length,
    })
  }
  for (const [role, name, path, constant] of [
    [0, 'Admission.Decision', 'governance/src/charter', 'DECISION'],
    [0, 'Admission.Plan', 'governance/src/charter', 'PLAN'],
    [0, 'Admission.RecordSeal', 'workshop/src/succession', 'RECORD_SEAL'],
    [0, 'Admission.RecordAbort', 'workshop/src/succession', 'RECORD_ABORT'],
    [3, 'Residents.Controller', 'governance/src/charter', 'CONTROLLER'],
    [8, 'Stake.Position', 'governance/src/charter', 'POSITION'],
    [2, 'WorldCatalog.Publish', 'world-registry/src/permissions', 'PUBLISH'],
    [5, 'Trade.InstallIssuer', 'world-registry/src/permissions', 'INSTALL'],
    [7, 'Governance.RecordSeal', 'world-registry/src/permissions', 'SEAL'],
    [7, 'Governance.RecordAbort', 'world-registry/src/permissions', 'ABORT'],
    [9, 'Succession.Schedule', 'world-registry/src/permissions', 'SCHEDULE'],
    [9, 'Succession.Activate', 'world-registry/src/permissions', 'ACTIVATE'],
    [5, 'Trade.Settle', 'workshop/src/lib', 'SETTLE'],
    [5, 'Trade.Issuer', 'workshop/src/succession', 'ISSUER'],
    [3, 'Residents.Controller', 'workshop/src/succession', 'CONTROLLER'],
    [2, 'WorldCatalog.EditionOf', 'land/src/trade', 'EDITION'],
    [3, 'ResidentIdentity.ControlOf', 'land/src/trade', 'CONTROL'],
    [5, 'Delivery.Accept', 'world/src/delivery_stock', 'ACCEPT'],
    [2, 'WorldCatalog.TypeAt', 'resident/src/birth', 'TYPE_AT'],
    [4, 'WorldMobility.Visit', 'land/src/purchase', 'VISIT'],
    [4, 'Placement.Prepare', 'resident/src/birth', 'PREPARE'],
    [4, 'Placement.Decide', 'resident/src/birth', 'DECIDE'],
    [3, 'Access.Authorize', 'action', 'AUTHORIZE'],
    [3, 'Access.Release', 'action', 'RELEASE'],
    [3, 'Access.Witness', 'world/src/social', 'WITNESS'],
    [4, 'Neighborhood.Presence', 'message/src/lib', 'PRESENCE'],
  ]) {
    if (district && role !== 4) continue
    const line = readFileSync('contracts/' + path + '.rs', 'utf8')
      .split('const ' + constant + ':')[1]
      ?.split('=')[1]
    assert.equal(
      line?.match(/0x[0-9a-f]{32}/)?.[0],
      builds.get(role).headers[name],
      path + ' ' + constant,
    )
  }
  return builds
}
if (import.meta.main) {
  const district = process.argv[2] === '--district-index'
  assert.equal(process.argv.length, district ? 3 : 2)
  const builds = buildPrograms(undefined, { district })
  if (district) {
    const { deployedCode } = await import('../dist/foundationHeaders.js')
    const world = builds.get(4)
    assert.equal(builds.size, 1)
    assert.deepEqual(Object.entries(world.headers), Object.entries(deployedCode[4].headers))
    assert.notEqual(world.codeId, deployedCode[4].codeId)
  }
  for (const { pkg, codeId, bytes } of builds.values()) console.log(pkg, codeId, bytes)
}
