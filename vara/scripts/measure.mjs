// Isolated node only. Record the whole execution block, including Gear's inherent extrinsic.
import assert from 'node:assert/strict'
import { blake2AsHex } from '@polkadot/util-crypto'
import { u8aToHex } from '@polkadot/util'
import { uploadGas, size } from './budget.mjs'
import { submit } from './chain.mjs'
import { performance } from 'node:perf_hooks'

export function record(row) {
  console.log('M004 ' + JSON.stringify(row, (_, x) => (typeof x === 'bigint' ? String(x) : x)))
}

export async function meter({ api, ws }, profile) {
  const limit = api.consts.gear.schedule.toJSON().limits
  const blockGas = api.consts.gearGas.blockGasLimit.toBigInt()
  const gasPrice = api.consts.gearBank.gasMultiplier.toJSON().valuePerGas
  record({
    kind: 'environment',
    profile,
    chain: api.genesisHash.toHex(),
    version: api.runtimeVersion.specVersion.toNumber(),
    node: process.version,
    runtime: (await api.rpc.state.getStorageHash('0x3a636f6465')).toHex(),
    limit,
    blockGas,
    gasPrice,
  })
  async function execute(tx, pair, action, details = {}, progress) {
    let hash
    const start = performance.now()
    const result = await submit(
      tx,
      pair,
      (at) => {
        hash = at
      },
      progress?.included,
    )
    const elapsed = performance.now() - start
    const view = await api.at(hash)
    const [height, events, header, gearHeight] = await Promise.all([
      view.query.system.number(),
      view.query.system.events(),
      api.rpc.chain.getHeader(hash),
      view.query.gear.blockNumber(),
    ])
    const before = await api.at(header.parentHash)
    const balance = async (state) =>
      (await state.query.system.account(pair.publicKey)).data.free.toBigInt()
    const [opening, closing] = await Promise.all([balance(before), balance(view)])
    const rows = events.map(({ event }) => event)
    const fees = rows.filter((e) => e.method === 'TransactionFeePaid')
    assert.equal(fees.length, 1, 'measurement requires an exclusive block')
    const gear = rows.filter((e) => e.section === 'gear')
    const transaction = {
      kind: 'transaction',
      action,
      ...details,
      hash,
      height,
      gearHeight,
      elapsed,
      fee: fees[0].data[1].toString(),
      opening,
      closing,
      bank: (await view.query.gearBank.bankAddress()).toString(),
      balances: rows
        .filter((e) => e.section === 'balances')
        .map((e) => [e.method, e.data.toJSON()]),
      events: gear.map((e) => [e.method, e.data.toJSON()]),
    }
    record(transaction)
    await progress?.verify(transaction)
    return result
  }
  async function upload([id, code, init], pair, salt, registry) {
    const codeId = blake2AsHex(code)
    const data = u8aToHex(code)
    // The 6852d7b directory constructor verifies its salted address. The Gas RPC
    // cannot supply that salt. Retain the rejection as evidence for this baseline only.
    let gas
    try {
      gas = await ws.send('gear_calculateGasForUpload', [
        u8aToHex(pair.publicKey),
        data,
        init,
        0,
        true,
      ])
    } catch (err) {
      if (id !== registry || !String(err).includes('Program terminated with a trap')) throw err
      gas = { error: String(err) }
    }
    const allocation = gas.error ? 50000000000 : uploadGas(gas.min_limit, Number(blockGas))
    const result = await execute(
      api.tx.gear.uploadProgram(data, u8aToHex(salt), init, allocation, 0, true),
      pair,
      'upload',
      { codeId, id, bytes: code.length, init, gas, allocation },
    )
    const compiled = (await api.query.gearProgram.instrumentedCodeStorage(codeId)).unwrap()
    const meta = (await api.query.gearProgram.codeMetadataStorage(codeId)).unwrap()
    assert.equal(meta.originalCodeLen.toNumber(), code.length)
    size({ bytes: code.length, instrumented: compiled.bytes.length, limit: limit.codeLen })
    record({
      kind: 'instrumentation',
      codeId,
      id,
      bytes: code.length,
      instrumented: compiled.bytes.length,
      limit: limit.codeLen,
      meta: meta.toJSON(),
    })
    return result
  }
  return { execute, upload }
}
