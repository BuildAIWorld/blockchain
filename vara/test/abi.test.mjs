import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { verifyAbi } from '../scripts/abi.mjs'
import { checkLock, checkProgram } from '../scripts/check-foundations.mjs'
import candidate from '../scripts/foundations.json' with { type: 'json' }

test('offline ABI lock matches the approved candidate', () => {
  checkLock()
  assert.throws(() => checkLock(Buffer.from('unreviewed')), /ABI lock/)
})

test('Wilderness forwards each named argument to its matching handler in wire order', () => {
  const file = new URL('../contracts/legacy/genesis/src/wilderness.rs', import.meta.url)
  const source = readFileSync(file, 'utf8')
  // A selector cannot detect swapping two arguments with the same Rust type.
  const routes = source.split('#[export]').slice(1)
  const headers = readFileSync(new URL('../sdk/genesisHeaders.ts', import.meta.url), 'utf8')
  const service = headers.split('export const genesisHeaders = {')[1].split('}')[0]
  const methods = [...service.matchAll(/(\w+): '0x/g)].map(([, name]) => name)
  const remaining = new Set(methods)
  assert.ok(remaining.delete('New')) // The constructor belongs to Genesis.
  for (const route of routes) {
    const [, name, inputs, body] = route.match(
      /pub fn (\w+)\((.*?)\)\s*(?:->[^{]+)?\{([^{}]+)\}/s,
    )
    const method = name.replace(/(?:^|_)(\w)/g, (_, c) => c.toUpperCase())
    assert.ok(remaining.delete(method), name)
    const args = [...inputs.matchAll(/(\w+)\s*:(?!:)/g)].map(([, arg]) => arg)
    const call = body.replaceAll(/\s/g, '').replace(/,\)/, ')').replace(/;$/, '')
    assert.equal(call, 'self.0.' + name + '(' + args.join(',') + ')', method)
  }
  assert.deepEqual([...remaining], [])
})

test('candidate requires all five programs and rejects same-length code changes', () => {
  assert.deepEqual(Object.keys(candidate.programs).sort(), [
    'birth',
    'genesis',
    'voting-bond',
    'workshop',
    'world-registry',
  ])
  for (const artifact of Object.values(candidate.programs)) {
    assert.throws(() => checkProgram(Buffer.alloc(0), artifact), /size mismatch/)
    assert.throws(() => checkProgram(Buffer.alloc(artifact.bytes), artifact), /code mismatch/)
  }
})

test('all v13 to v26 world routes match their snapshots, including the cross-program pin', () => {
  for (const name of [
    'worldRegistryHeaders',
    'bondHeaders',
    'birthHeaders',
    'workshopHeaders',
    'genesisHeaders',
  ]) {
    const source = readFileSync(new URL('../sdk/' + name + '.ts', import.meta.url), 'utf8')
    verifyAbi(name, source)
    assert.throws(() => verifyAbi(name, source.replace('0x474d', '0x474e')), /Incompatible/)
  }
})

test('the identity service cannot silently change a selector', () => {
  const source = readFileSync(new URL('../sdk/genesisHeaders.ts', import.meta.url), 'utf8')
  const changed = source.replace("ConsumeProof: '0x474d", "ConsumeProof: '0x474e")
  assert.throws(() => verifyAbi('genesisHeaders', changed), /Incompatible/)
})

test('the world clock cannot silently change its selector', () => {
  const source = readFileSync(new URL('../sdk/worldRegistryHeaders.ts', import.meta.url), 'utf8')
  const changed = source.replace("SkyAt: '0x474d", "SkyAt: '0x474e")
  assert.throws(() => verifyAbi('worldRegistryHeaders', changed), /Incompatible/)
})

test('spatial queries cannot silently change selectors', () => {
  for (const [name, method] of [
    ['worldRegistryHeaders', 'GridManifest'],
    ['worldRegistryHeaders', 'Locate'],
    ['genesisHeaders', 'SurfaceAt'],
    ['genesisHeaders', 'ClimateManifest'],
    ['genesisHeaders', 'RegionalWeather'],
    ['genesisHeaders', 'EnvironmentAt'],
    ['genesisHeaders', 'Journey'],
    ['genesisHeaders', 'MoveAndRegister'],
    ['genesisHeaders', 'SurveyLimits'],
    ['genesisHeaders', 'ClosedRound'],
    ['genesisHeaders', 'Chunk'],
    ['workshopHeaders', 'Collect'],
    ['bondHeaders', 'Position'],
    ['worldRegistryHeaders', 'RecordSeal'],
    ['worldRegistryHeaders', 'Vote'],
    ['worldRegistryHeaders', 'Schedule'],
    ['worldRegistryHeaders', 'Finish'],
    ['worldRegistryHeaders', 'Current'],
    ['worldRegistryHeaders', 'Change'],
    ['worldRegistryHeaders', 'Preimage'],
    ['workshopHeaders', 'Activate'],
    ['genesisHeaders', 'InstallIssuer'],
  ]) {
    const source = readFileSync(new URL('../sdk/' + name + '.ts', import.meta.url), 'utf8')
    const changed = source.replace(method + ": '0x474d", method + ": '0x474e")
    assert.throws(() => verifyAbi(name, changed), /Incompatible/)
  }
})
