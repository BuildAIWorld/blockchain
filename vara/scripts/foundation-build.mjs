// Independent builds, a common dependency cache, no deployment side effects.
import { fileURLToPath } from 'node:url'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync, realpathSync } from 'node:fs'
import { resolve } from 'node:path'
import { blake2AsHex } from '@polkadot/util-crypto'
import { checkVerifier, verifier40 as beacon } from './beacon.mjs'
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
  ['treasury', 'treasury'],
]
export function buildPrograms(target = resolve('contracts/target')) {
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
  // The child has its own ABI and code lock. It is never a twelfth static peer.
  const partition = (...args) => execFileSync('cargo', args, {
    cwd: 'contracts/partition', env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'],
  })
  partition('test', '--locked', '--lib')
  partition('build', '--locked', '--release', '--target', 'wasm32v1-none')
  const child = readFileSync(resolve(target, 'wasm32v1-none/release/world_partition.wasm'))
  const source = readFileSync('contracts/world/src/partitions.rs', 'utf8')
  const pinned = readFileSync('contracts/shared/partition_code.rs', 'utf8').split('const CODE: [u8; 32] = [')[1].split(']')[0].match(/\d+/g)
  assert.equal(blake2AsHex(child), '0x' + Buffer.from(pinned.map(Number)).toString('hex'))
  const headers = Object.fromEntries(partition('run', '--locked', '--example', 'headers')
    .trim().split(/\r?\n/).map((line) => line.split(' ')))
  for (const name of ['Storage.Put', 'Storage.Cells', 'Storage.Archive', 'Program.New']) {
    assert(source.includes(headers[name]), name)
  }
  const ledger = readFileSync('contracts/land/src/shards.rs', 'utf8')
  assert.deepEqual(Object.keys(headers).slice(7,9), ['Vault.Apply', 'Vault.Read'])
  for (const key of ['Vault.Apply', 'Vault.Read']) assert(ledger.includes(headers[key]), key)
  const positions = readFileSync('contracts/world/src/positions.rs','utf8')
  for (const key of ['Vault.Apply','Vault.Read']) assert(positions.includes(headers[key]), key)
  const archive = readFileSync('contracts/shared/archive.rs','utf8')
  for (const key of ['Records.Commit','Records.Find']) assert(archive.includes(headers[key]), key)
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
    const base = resolve(target, 'wasm32v1-none/release', flags.length ? file : 'world_' + file)
    const large = [3, 4, 5, 7, 9].includes(role)
    if (large) {
      cargo(
        'rustc',
        '--release',
        '--lib',
        '--target',
        'wasm32v1-none',
        '--',
        '-Zlocation-detail=none',
        '-Zfmt-debug=none',
      )
      optimize(base + '.wasm', base + '.small.wasm', '-Oz', '--converge')
      optimize(base + '.small.wasm', base + '.opt.wasm', '--flatten', '--rereloop', '-Oz')
    } else cargo('build', ...flags, '--release', '--target', 'wasm32v1-none')
    const code = readFileSync(base + (large ? '.opt.wasm' : '.wasm'))
    const rows = cargo('run', '--example', example)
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
    else assert.equal(headers['Directory.Attest'], '0x474d01108b1c68dc8435fb8901000000')
    builds.set(role, {
      role,
      pkg,
      code,
      headers,
      codeId: blake2AsHex(code),
      bytes: code.length,
    })
  }
  for (const [role, name, path, constant] of [
    [4, 'Rounds.Sample', 'world/src/rounds', 'SAMPLE'],
    [4, 'Rounds.Settle', 'world/src/rounds', 'SETTLE'],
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
    [4, 'Positions.Flush', 'world/src/positions', 'FLUSH'],
    [4, 'WorldRecords.Compact', 'world/src/archive', 'COMPACT'],
    [3, 'Access.Release', 'world/src/archive', 'RELEASE'],
    [5, 'Records.Compact', 'land/src/archive', 'COMPACT'],
    [3, 'Access.Release', 'land/src/archive', 'RELEASE'],
    [5, 'Ledger.Flush', 'land/src/shards', 'FLUSH'],
    [5, 'Delivery.Accept', 'world/src/delivery_stock', 'ACCEPT'],
    [2, 'WorldCatalog.TypeAt', 'resident/src/birth', 'TYPE_AT'],
    [4, 'Partitions.Flush', 'world/src/partitions', 'FLUSH_REGION'],
    [4, 'Partitions.Archive', 'world/src/partitions', 'SEAL_ROUND'],
    [4, 'Distribution.Facts', 'land/src/map', 'FACTS'],
    [4, 'WorldMobility.Visit', 'land/src/purchase', 'VISIT'],
    [4, 'Placement.Prepare', 'resident/src/birth', 'PREPARE'],
    [4, 'Placement.Decide', 'resident/src/birth', 'DECIDE'],
    [3, 'Access.Authorize', 'shared/action', 'AUTHORIZE'],
    [3, 'Access.Release', 'shared/action', 'RELEASE'],
    [3, 'Access.Witness', 'world/src/social', 'WITNESS'],
    [4, 'Neighborhood.Presence', 'message/src/lib', 'PRESENCE'],
    [10, 'Vault.Deposit', 'shared/funds', 'DEPOSIT'],
    [10, 'Vault.ScheduleBurn', 'governance/src/charter', 'SCHEDULE_BURN'],
    [10, 'Vault.CancelBurn', 'governance/src/charter', 'CANCEL_BURN'],
    [4, 'WorldActivity.Record', 'shared/activity_log', 'RECORD'],
    [4, 'WorldExploration.UpdateLimits', 'governance/src/charter', 'UPDATE_LIMITS'],
    [4, 'Settlement.ScheduleRules', 'governance/src/charter', 'SCHEDULE_RULES'],
    [6, 'Conversation.SetWindows', 'governance/src/charter', 'SET_WINDOWS'],
  ]) {
    const line = readFileSync('contracts/' + path + '.rs', 'utf8')
      .split('const ' + constant + ':')[1]
      ?.split('=')[1]
    assert.equal(
      line?.match(/0x[0-9a-f]{32}/)?.[0],
      builds.get(role).headers[name],
      path + ' ' + constant,
    )
  }
  const invoke = (...args) =>
    execFileSync('cargo', args, {
      cwd: 'contracts/beacon',
      env,
      stdio: ['ignore', 'pipe', 'inherit'],
    })
  invoke('test', '--locked', '--lib')
  invoke('build', '--locked', '--lib', '--release', '--target', 'wasm32v1-none')
  const verifier = readFileSync(resolve(target, 'wasm32v1-none/release/world_beacon.wasm'))
  checkVerifier(verifier, beacon)
  const callback = readFileSync('contracts/beacon/lib.rs', 'utf8').match(
    /SUBMIT: .*hex!\("([a-f0-9]{32})"/,
  )
  assert.equal('0x' + callback[1], builds.get(4).headers['Rounds.Submit'])
  const sender = readFileSync('contracts/world/src/rounds.rs', 'utf8').match(
    /const BEACON: .*?= \[([\d,\s]+)\]/,
  )
  assert.equal(
    '0x' + Buffer.from(sender[1].match(/\d+/g).map(Number)).toString('hex'),
    beacon.address,
  )
  return builds
}
if (import.meta.main) {
  assert.equal(process.argv.length, 2)
  const builds = buildPrograms()
  for (const { pkg, codeId, bytes } of builds.values()) console.log(pkg, codeId, bytes)
}
