// Reconcile public DEV journals with finalized upload extrinsics. No signing.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { blake2AsHex } from '@polkadot/util-crypto'
import { query } from '../dist/registry.js'
import { onDev } from './chain.mjs'
import reviewed from './foundation-contracts.json' with { type: 'json' }

export async function evidence({ api, ws: apiProvider }, count) {
  const first = (await api.rpc.chain.getBlockHash(1)).toHex()
  const journal = JSON.parse(readFileSync('.local/release-' + first + '.json', 'utf8'))
  const { at, pin, peers, abiHash, transition } = journal
  assert(journal.verified && pin.block === first && journal.first === first)
  assert.equal(pin.network, api.genesisHash.toHex())
  assert.equal(pin.root.address, peers[0])
  assert.equal(pin.codes.length, count)
  assert.deepEqual(
    pin.codes,
    reviewed.slice(0, count).map((p) => p.codeId),
  )
  assert.equal(
    abiHash,
    blake2AsHex(JSON.stringify(reviewed.slice(0, count).map((p, i) => [i, p.headers]))),
  )
  const finalized = await api.rpc.chain.getFinalizedHead()
  const end = (await api.rpc.chain.getHeader(at)).number.toNumber()
  assert(end <= (await api.rpc.chain.getHeader(finalized)).number.toNumber())
  assert.equal((await api.rpc.chain.getBlockHash(end)).toHex(), at)
  const view = await api.at(at)
  const limit = api.consts.gear.schedule.toJSON().limits.codeLen
  const uploads = []
  for (let n = end; n > 0 && uploads.length < count; n--) {
    const hash = await api.rpc.chain.getBlockHash(n)
    const { block } = await api.rpc.chain.getBlock(hash)
    for (const tx of block.extrinsics) {
      if (!api.tx.gear.uploadProgram.is(tx.method)) continue
      const [code, salt] = tx.method.args
      if (salt.toHex() !== pin.root.origin) continue
      const codeId = blake2AsHex(code.toU8a(true))
      const role = pin.codes.indexOf(codeId)
      assert(role >= 0)
      const address = peers[role]
      const active = (await view.query.gearProgram.programStorage(address)).toJSON()?.active
      assert.equal(active?.codeId, codeId)
      const instrumented = (await view.query.gearProgram.instrumentedCodeStorage(codeId)).unwrap()
        .bytes.length
      assert(instrumented <= limit)
      uploads.push({
        role,
        address,
        codeId,
        instrumented,
        height: n,
        block: hash.toHex(),
        tx: tx.hash.toHex(),
      })
    }
  }
  uploads.sort((a, b) => a.role - b.role)
  assert.deepEqual(
    uploads.map((p) => p.role),
    Array.from({ length: count }, (_, i) => i),
  )
  if (count === 11) {
    assert.equal(transition.blocks.length, 3)
    for (const [i, hash] of transition.blocks.entries()) {
      const block = await api.at(hash)
      if (i === 0) {
        for (const role of [3, 4, 5]) {
          const { headers, services } = reviewed[role]
          const pending = await query(
            { api, ws: apiProvider, program: peers[role], owner: pin.root.charter.founder },
            headers['Settlement.RuleByVersion'] + '02000000',
            hash,
            'Option<(u32,u32,H256,H256,(u128,u128,u128,u128,u128),(u16,u16,u16,u16,u16),(u32,u32,u32,u32,u32))>',
            0,
            services.indexOf('Settlement'),
          )
          assert.deepEqual(pending, transition.next)
        }
      }
      assert.equal(
        Number((await block.query.gear.blockNumber()).toString()),
        transition.start + i - 1,
      )
    }
  }
  return {
    network: pin.network,
    first,
    at,
    world: pin.root.origin,
    abi: pin.abi,
    abiHash,
    limit,
    uploads,
    transition,
  }
}
if (import.meta.main) {
  const result = {}
  for (const [mode, port, count] of [
    ['game', 19945, 7],
    ['council', 19946, 11],
  ]) {
    await onDev(async (ctx) => {
      result[mode] = await evidence(ctx, count)
    }, port)
  }
  console.log(JSON.stringify(result, null, 2))
}
