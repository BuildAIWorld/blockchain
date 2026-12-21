import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'

const read = (file) => readFileSync(new URL(file, import.meta.url), 'utf8')
const targets = {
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

function expected(version, program, count, source) {
  const table = read('../../../docs/development/vara-v' + version + '-abi.md')
    .split('## ' + program + ' · ')[1]
    ?.split('\n## ')[0]
  assert.ok(table, program)
  // Keep historical documentation intact. Only the current constructor is executable.
  const replaced = ['Genesis', 'WorldRegistry'].includes(program) && version === 13
  const headers = replaced ? expected(program === 'Genesis' ? 23 : 24, program, 1, source) : {}
  const rows = table.matchAll(
    /^\| `(\w+)` [^|]+\| `([^`]+)` \| `([^`]+)` \| `(0x[\da-f]{32})` \|/gm,
  )
  for (const [, method, args, result, header] of rows) {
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
  const source = read('../contracts/' + dir + '/src/lib.rs')
  const wanted = { [name]: expected(name === 'workshopHeaders' ? 20 : 13, program, count, source) }
  if (name === 'workshopHeaders') wanted.productionHeaders = expected(24, 'Production', 4, source)
  if (extra)
    wanted[extra] = expected(
      14,
      program,
      extraCount,
      dir === 'genesis' ? read('../contracts/genesis/src/catalog.rs') : source,
    )
  if (name === 'worldRegistryHeaders') {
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
    const identity = read('../contracts/genesis/src/identity.rs')
    for (const [service, headers, file, count] of [
      ['WorldMobility', 'mobilityHeaders', 'mobility', 6],
      ['WorldExploration', 'explorationHeaders', 'frontier', 4],
    ]) {
      const body = read('../contracts/genesis/src/' + file + '.rs').split(
        'impl ' + service + '<',
      )[1]
      wanted[headers] = expected(23, service, count, body)
    }
    wanted.atlasHeaders = expected(24, 'WorldAtlas', 3, read('../contracts/genesis/src/atlas.rs'))
    wanted.tradeHeaders = expected(20, program, 7, read('../contracts/genesis/src/trade.rs'))
    wanted.climateHeaders = expected(22, program, 3, read('../contracts/genesis/src/climate.rs'))
    wanted.surfaceHeaders = expected(19, program, 1, read('../contracts/genesis/src/terrain.rs'))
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
  }
  if (name === 'worldRegistryHeaders')
    pin('workshop/src/lib', 'ATTEST', wanted.admissionHeaders.AttestIssuer)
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
