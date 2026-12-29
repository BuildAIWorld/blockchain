// Stateless quicknet verifier. It holds no account keys or world privileges.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { u8aToHex } from '@polkadot/util'
import { blake2AsHex } from '@polkadot/util-crypto'
import { onDev, submit } from './chain.mjs'
import original from './game-dev-v31-solo.json' with { type: 'json' }

// Unbound ABI 37 verifier. Historical relay targets retain their original address.
export const verifier37 = Object.freeze({
  codeId: '0x69ed54368a865c519b11040f66d48a81570850bd5d5459b7d93b33e967f6a480',
  address: '0x7efdd7a476bf1689cb57619c3f8e7a69e5b2dd504ea422b88d3b7475c88483f3',
})
export const verifier40 = Object.freeze({
  codeId: '0xd59ce88d5a91933190229b0ae90fa52e5f78b873cb98000c12b173cd1dfd59bc',
  address: '0x0d7003174b7777f2da2ad8058a45d4a063da6fb18100dff5ca34f6f11f547639',
})
export const beacon = Object.freeze({
  codeId: '0xa3fe77a4d54bf819335092822df3b8cd2b46725b8cfeff78e5752250d2b21be0',
  address: '0xe1329031291deee40f94be133c335e0b66fe2eed0b44248b5531cc4e45e36ee8',
})
const salt = blake2AsHex('MAW/quicknet/1')
export function verifier(expected = beacon) {
  return checkVerifier(readFileSync('contracts/target/wasm32v1-none/release/world_beacon.wasm'), expected)
}
export function checkVerifier(bytes, expected) {
  const codeId = blake2AsHex(bytes)
  const address = blake2AsHex(
    Buffer.concat([
      Buffer.from('program_from_user'),
      Buffer.from(codeId.slice(2) + salt.slice(2), 'hex'),
    ]),
  )
  assert.deepEqual({ codeId, address }, expected)
  return { bytes, codeId, address }
}

export function payload(api, world, round, pulse, signature) {
  return u8aToHex(
    api.createType('(H256,u32,u32,[u8;48])', [world, round, pulse, signature]).toU8a(),
  )
}

export async function verify({ api, ws, alice }, expected = beacon) {
  assert.equal((await api.rpc.chain.getBlockHash(1)).toHex(), original.block)
  const { bytes, codeId, address } = verifier(expected)
  const owner = u8aToHex(alice.publicKey)
  const limit = api.consts.gearGas.blockGasLimit.toNumber()
  console.log({ codeId, address, size: bytes.length, limit })
  if ((await api.query.gearProgram.programStorage(address)).isNone) {
    const code = u8aToHex(bytes)
    const gas = await ws.send('gear_calculateGasForUpload', [owner, code, '0x', 0, true])
    assert(gas.min_limit < limit / 2)
    await submit(
      api.tx.gear.uploadProgram(code, salt, '0x', Math.max(5e10, gas.min_limit * 2), 0, true),
      alice,
    )
  }
  const view = await api.at(await api.rpc.chain.getFinalizedHead())
  const active = (await view.query.gearProgram.programStorage(address)).toJSON()?.active
  assert.equal(active?.codeId, codeId)
  assert.equal(active.state.initialized, null)
  const sig =
    '0xa125b604964f2cad8845290541e93f067253aae09256351961ce63edbdd73545980bbcf3eeb65ea9ae7611c9b553c655'
  const cost = (pulse) =>
    ws.send('gear_calculateGasForHandle', [
      owner,
      address,
      payload(api, owner, 1, pulse, sig),
      0,
      true,
    ])
  console.log(await cost(35196525))
  await assert.rejects(cost(35196526))
  console.log('Wrong round rejected')
}
if (import.meta.main) {
  assert.deepEqual(process.argv.slice(2), ['--install-dev'])
  await onDev(verify)
}
