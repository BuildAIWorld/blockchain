// P01. Read a single, pinned DEV head. No signer or deployment path.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { blake2AsHex } from '@polkadot/util-crypto'
import { deployedCode } from '../dist/foundationHeaders.js'
import { openFoundation } from '../dist/foundation.js'
import { connectReader } from '../dist/transactions.js'
import { VARA_LOCAL } from '../dist/config.js'
import { programs } from './foundation-build.mjs'

// Gear 2.2.1 code/utils.rs counts the sum of parameter and result arities
// over each input function type, including signatures with no live callers.
export function sections(bytes) {
  assert(WebAssembly.validate(bytes))
  let i = 8,
    parameters = 0,
    dataSegmentsAmount = 0,
    typeSectionLen = 0
  function unsigned() {
    let value = 0
    for (let shift = 0; shift <= 28; shift += 7) {
      const byte = bytes[i++]
      assert(byte !== undefined)
      value += (byte & 127) * 2 ** shift
      if (!(byte & 128)) return value
    }
    throw Error('Wasm section length')
  }
  function arity() {
    const count = unsigned()
    for (let j = 0; j < count; j++)
      assert([0x7f, 0x7e].includes(bytes[i++]), 'expected integer signatures')
    return count
  }
  while (i < bytes.length) {
    const id = bytes[i++],
      length = unsigned(),
      end = i + length
    assert(end <= bytes.length)
    if (id === 1) {
      typeSectionLen = length
      const types = unsigned()
      for (let j = 0; j < types; j++) {
        assert.equal(bytes[i++], 0x60)
        parameters = Math.max(parameters, arity() + arity())
      }
      assert.equal(i, end)
    }
    if (id === 11) dataSegmentsAmount = unsigned()
    i = end
  }
  return { parameters, dataSegmentsAmount, typeSectionLen }
}
export function checkLimits(actual, limits) {
  const aboveReference = []
  for (const [key, n] of Object.entries(actual)) {
    const max = limits[key]
    assert(Number.isSafeInteger(n) && n >= 0 && Number.isSafeInteger(max) && max > 0, key)
    assert(n <= max, key + ' exceeds node limit')
    if (n * 4 > max * 3) aboveReference.push(key)
  }
  return aboveReference
}
async function inspect(reader, pin) {
  const { api } = reader.registry
  assert.equal((await api.rpc.chain.getBlockHash(1)).toHex(), pin.first)
  assert.equal((await api.rpc.system.chainType()).toString(), 'Development')
  const world = await openFoundation(reader.registry, pin)
  const view = await api.at(world.at)
  const { limits, dbWeights, instantiationWeights, loadAllocationsWeight } =
    view.consts.gear.schedule.toJSON()
  const rate = ({ refTime, proofSize }) => {
    assert.equal(proofSize, 0)
    assert(Number.isSafeInteger(refTime) && refTime > 0)
    return refTime
  }
  const rates = {
    read: rate(dbWeights.read),
    readPerByte: rate(dbWeights.readPerByte),
    loadAllocations: rate(loadAllocationsWeight),
    sections: Object.fromEntries(
      Object.entries(instantiationWeights).map(([name, weight]) => {
        assert(name.endsWith('PerByte'))
        return [name.slice(0, -7), rate(weight)]
      }),
    ),
  }
  const runtime = (await api.rpc.state.getStorageHash('0x3a636f6465', world.at)).toHex()
  const rows = []
  for (const [role, { pkg, codeId, bytes }] of deployedCode.entries()) {
    const base = (role ? 'world_' : '') + programs[role][1]
    const file = base + ([3, 4, 5, 7, 9].includes(role) ? '.opt' : '') + '.wasm'
    const raw = readFileSync('contracts/target/wasm32v1-none/release/' + file)
    assert.equal(blake2AsHex(raw), codeId)
    assert.equal(raw.length, bytes)
    const store = view.query.gearProgram
    const address = world.peers[role]
    const active = (await store.programStorage(address)).toJSON()?.active
    assert.equal(active?.codeId, codeId)
    assert.equal(active.state.initialized, null)
    const metadata = (await store.codeMetadataStorage(codeId)).unwrap().toJSON()
    const installed = (await store.instrumentedCodeStorage(codeId)).unwrap()
    const before = sections(raw)
    const code = installed.bytes.toU8a(true)
    const { typeSectionLen } = sections(code)
    assert.equal(typeSectionLen, installed.instantiatedSectionSizes.typeSection.toNumber())
    assert.equal(metadata.originalCodeLen, bytes)
    assert.equal(code.length, metadata.instrumentationStatus.instrumented.codeLen)
    const actual = {
      parameters: before.parameters,
      dataSegmentsAmount: before.dataSegmentsAmount,
      typeSectionLen,
      codeLen: code.length,
    }
    const aboveReference = checkLimits(actual, limits)
    rows.push({
      aboveReference,
      pkg,
      address,
      codeId,
      bytes,
      staticPages: metadata.staticPages,
      actual,
      sectionBytes: installed.instantiatedSectionSizes.toJSON(),
    })
  }
  return {
    pin,
    chain: api.genesisHash.toHex(),
    runtime,
    rates,
    at: world.at,
    version: view.runtimeVersion.specVersion.toNumber(),
    limits,
    rows,
  }
}
if (import.meta.main) {
  const pin = JSON.parse(readFileSync('dist/foundation.world.json'))
  const reader = await connectReader({ network: 'vara', genesis: VARA_LOCAL }, pin.registry)
  try {
    console.log(JSON.stringify(await inspect(reader, pin), null, 2))
  } finally {
    reader.close()
  }
}
