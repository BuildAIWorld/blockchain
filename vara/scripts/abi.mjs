import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'

// Historical v13-v26 reference only. The active selectors are validated by
// foundation-build against each independently compiled program.
const archive = new Map()
function read(file) {
  if (!file.startsWith('../contracts/')) return readFileSync(new URL(file, import.meta.url), 'utf8')
  if (!archive.has(file))
    archive.set(
      file,
      execFileSync(
        'git',
        ['show', '6852d7b650eb0340dffa4eea5e1b6b6f6217be11:vara/' + file.slice(3)],
        { cwd: import.meta.dirname, encoding: 'utf8' },
      ),
    )
  return archive.get(file)
}
const targets = {
  bondHeaders: ['voting-bond', 'VotingBond', 4],
  workshopHeaders: ['workshop', 'Workshop', 4],
  worldRegistryHeaders: ['world-registry', 'WorldRegistry', 5],
  birthHeaders: ['birth', 'Birth', 6, 'selectionHeaders', 2],
  genesisHeaders: ['genesis', 'Genesis', 58, 'catalogHeaders', 8],
}

// Header IDs alone don't encode constructor argument order or parameter names.
// Check the simple signatures used by these services alongside Sails metadata.
function signature(text) {
  return text.replaceAll(/\s/g, '').replaceAll(/,(?=\))/g, '')
}

const routes = read('./abi.lock')
  .trimEnd()
  .split(/\r?\n/)
  .map((row) => row.split('\t'))

function expected(version, program, count, source) {
  const rows = routes.filter(([v, service]) => v === 'v' + version && service === program)
  assert.ok(rows.length, program)
  // Keep historical documentation intact. Only the current constructor is executable.
  const replaced = ['Genesis', 'WorldRegistry'].includes(program) && version === 13
  const headers = replaced ? expected(program === 'Genesis' ? 23 : 25, program, 1, source) : {}
  for (const [, , method, args, result, header] of rows) {
    assert.ok(method && args && result && /^0x[\da-f]{32}$/.test(header), program)
    if (replaced && method === 'New') continue
    const fn =
      program === 'WorldMobility' && method === 'Move'
        ? 'move_resident'
        : method.replace(/[A-Z]/g, (c) => '_' + c.toLowerCase()).slice(1)
    const decl = source.match(
      new RegExp('pub (?:async )?fn ' + fn + '\\(([^{}]*?)\\)\\s*(?:->\\s*([^{}]+?))?\\s*\\{'),
    )
    assert.ok(decl, program + '.' + method)
    const inputs = decl[1].replace(/^\s*&(?:mut )?self\s*,?/, '')
    assert.equal(
      signature('(' + inputs + ')->' + (decl[2] ?? '()')),
      signature((args === '()' ? args : '(' + args + ')') + '->' + result),
      program + '.' + method,
    )
    headers[method] = header
  }
  assert.equal(Object.keys(headers).length, count, program)
  return headers
}

export function verifyAbi(name, generated) {
  const target = targets[name]
  if (!target) return
  const [dir, program, count, extra, extraCount] = target
  const source =
    read('../contracts/' + dir + '/src/lib.rs') +
    (dir === 'genesis' ? read('../contracts/genesis/src/wilderness.rs') : '')
  const wanted = {
    [name]: expected(
      ['workshopHeaders', 'bondHeaders'].includes(name) ? 25 : 13,
      program,
      count,
      source,
    ),
  }
  if (name === 'workshopHeaders') wanted.productionHeaders = expected(24, 'Production', 4, source)
  if (name === 'workshopHeaders')
    wanted.successionHeaders = expected(
      25,
      'Succession',
      7,
      read('../contracts/workshop/src/succession.rs'),
    )
  if (extra)
    wanted[extra] = expected(
      14,
      program,
      extraCount,
      dir === 'genesis' ? read('../contracts/genesis/src/catalog/service.rs') : source,
    )
  if (name === 'worldRegistryHeaders') {
    wanted.officeHeaders = expected(
      26,
      'Offices',
      4,
      read('../contracts/world-registry/src/governance/offices.rs'),
    )
    wanted.reviewHeaders = expected(
      25,
      'Review',
      2,
      read('../contracts/world-registry/src/governance/review.rs'),
    )
    wanted.governanceHeaders = expected(
      25,
      'Governance',
      16,
      read('../contracts/world-registry/src/governance/decisions.rs'),
    )
    wanted.admissionHeaders = expected(
      20,
      program,
      5,
      read('../contracts/world-registry/src/admission.rs'),
    )
    wanted.gridHeaders = expected(
      19,
      program,
      2,
      read('../contracts/world-registry/src/spatial.rs'),
    )
    wanted.skyHeaders = expected(16, program, 2, read('../contracts/world-registry/src/sky.rs'))
  }
  if (name === 'genesisHeaders') {
    const identity = read('../contracts/genesis/src/resident/identity.rs')
    for (const [service, headers, file, count] of [
      ['WorldMobility', 'mobilityHeaders', 'mobility', 6],
      ['WorldExploration', 'explorationHeaders', 'frontier', 4],
    ]) {
      const body = read('../contracts/genesis/src/world/' + file + '.rs').split(
        'impl ' + service + '<',
      )[1]
      wanted[headers] = expected(23, service, count, body)
    }
    wanted.atlasHeaders = expected(
      24,
      'WorldAtlas',
      3,
      read('../contracts/genesis/src/world/atlas.rs'),
    )
    wanted.tradeHeaders = expected(
      25,
      'Trade',
      7,
      read('../contracts/genesis/src/settlement/trade.rs'),
    )
    wanted.climateHeaders = expected(
      22,
      program,
      3,
      read('../contracts/genesis/src/environment/climate.rs'),
    )
    wanted.surfaceHeaders = expected(
      19,
      program,
      1,
      read('../contracts/genesis/src/world/terrain.rs'),
    )
    wanted.residentHeaders = expected(15, program, 9, identity)
    const types = signature(identity)
    for (const declaration of [
      'type World=([u8;32],ActorId);',
      'pub type ResidentRef=(World,u32,u64,u64);',
      'pub type Proof=(ActorId,[u8;32],u32,MessageId);',
    ]) {
      assert.ok(types.includes(signature(declaration)), declaration)
    }
  }
  function pin(file, key, expected) {
    const line = read('../contracts/' + file + '.rs')
      .split('const ' + key + ': [u8; 16] = [')[1]
      .split(']')[0]
    assert.equal(
      '0x' + Buffer.from(line.match(/0x[\da-f]+|\d+/g).map(Number)).toString('hex'),
      expected,
      key,
    )
  }
  if (name === 'genesisHeaders') {
    pin('world-registry/src/admission', 'PUBLISH', wanted.catalogHeaders.Publish)
    pin('world-registry/src/admission', 'INSTALL', wanted.tradeHeaders.InstallIssuer)
    pin('workshop/src/lib', 'SETTLE', wanted.tradeHeaders.Settle)
    pin('workshop/src/succession', 'ISSUER', wanted.tradeHeaders.Issuer)
    for (const file of ['workshop/src/succession', 'world-registry/src/governance'])
      pin(file, 'CONTROLLER', wanted.genesisHeaders.Controller)
  }
  if (name === 'worldRegistryHeaders')
    pin('workshop/src/lib', 'ATTEST', wanted.admissionHeaders.AttestIssuer)
  if (name === 'bondHeaders')
    pin('world-registry/src/governance', 'POSITION', wanted.bondHeaders.Position)
  if (name === 'workshopHeaders') {
    pin('world-registry/src/governance', 'ACTIVATE', wanted.successionHeaders.Activate)
    pin('world-registry/src/governance', 'PLAN', wanted.successionHeaders.Schedule)
    pin('workshop/src/succession', 'STAGE', wanted.successionHeaders.Stage)
  }
  if (name === 'worldRegistryHeaders') {
    pin('workshop/src/succession', 'RECORD_ABORT', wanted.governanceHeaders.RecordAbort)
    pin('workshop/src/succession', 'RECORD_SEAL', wanted.governanceHeaders.RecordSeal)
  }
  const actual = {}
  for (const [, service, body] of generated.matchAll(
    /export const (\w+) = \{([^}]+)\} as const/g,
  )) {
    actual[service] = Object.fromEntries(
      Array.from(body.matchAll(/(\w+): '(0x[\da-f]+)'/g), ([, key, value]) => [key, value]),
    )
  }
  assert.deepEqual(actual, wanted, 'Incompatible Sails ABI for ' + program)
  if (name === 'genesisHeaders') {
    const pin = read('../contracts/birth/src/lib.rs').match(
      /const ENROLL_EDITION: .*?= \[([^\]]+)\]/,
    )[1]
    const bytes = pin.match(/0x[\da-f]+/g).map(Number)
    assert.equal(
      '0x' + Buffer.from(bytes).toString('hex'),
      actual.catalogHeaders.EnrollEdition,
      'Birth forwarding route',
    )
  }
}
