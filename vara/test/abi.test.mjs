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

test('genesis deployment accepts only canonical independent sites', async () => {
  const { genesisSlots } = await import('../scripts/foundation-deploy.mjs')
  assert.deepEqual(genesisSlots([[0, 0]]), [1, Array(9).fill([0, 0])])
  const sites = Array.from({ length: 9 }, (_, i) => [-524287 + i * 4, 524286])
  assert.deepEqual(genesisSlots(sites), [9, sites])
  for (const bad of [
    [],
    [[5, 6]],
    [
      [0, 0],
      [0, 0],
    ],
    [
      [3, -3],
      [0, 0],
    ],
    [
      [0, 524287],
      [0, 0],
    ],
    [
      [-524288, 1],
      [0, 0],
    ],
    [
      [0.25, 4],
      [0, 0],
    ],
    [...sites, [12, 9]],
  ])
    assert.throws(() => genesisSlots(bad))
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
