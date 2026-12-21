import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { verifyAbi } from '../scripts/abi.mjs'

test('all v13 to v24 world routes match their snapshots, including the cross-program pin', () => {
  for (const name of [
    'worldRegistryHeaders',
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
  ]) {
    const source = readFileSync(new URL('../sdk/' + name + '.ts', import.meta.url), 'utf8')
    const changed = source.replace(method + ": '0x474d", method + ": '0x474e")
    assert.throws(() => verifyAbi(name, changed), /Incompatible/)
  }
})
