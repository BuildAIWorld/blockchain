// Finalized DEV snapshots only. Keep page digests and encoded sizes, never page contents.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { blake2AsHex } from '@polkadot/util-crypto'
import { openFoundation } from '../dist/foundation.js'
import { deployedCode } from '../dist/foundationHeaders.js'
import { connectReader } from '../dist/transactions.js'
import { VARA_LOCAL } from '../dist/config.js'

export async function readPages(api, at, actors) {
  const view = (await api.at(at)).query.gearProgram
  const programs = []
  for (const { address, codeId, pkg } of actors) {
    const { active } = (await view.programStorage(address)).toJSON()
    assert.equal(active.codeId, codeId)
    assert.equal(active.state.initialized, null)
    const infix = active.memoryInfix
    assert(Number.isInteger(infix))
    const pages = []
    for (const [key, value] of await view.memoryPages.entries(address, infix)) {
      const [who, memory, page] = key.args
      assert.equal(who.toHex(), address)
      assert.equal(memory.toNumber(), infix)
      const data = value.unwrap().toU8a()
      pages.push({ id: page.toNumber(), bytes: data.length, hash: blake2AsHex(data) })
    }
    pages.sort((a, b) => a.id - b.id)
    programs.push({ pkg, address, codeId, infix, pages })
  }
  return { at, programs }
}

if (import.meta.main) {
  const pin = JSON.parse(readFileSync('dist/foundation.world.json'))
  const reader = await connectReader({ network: 'vara', genesis: VARA_LOCAL }, pin.registry)
  try {
    const { api } = reader.registry
    assert.equal((await api.rpc.chain.getBlockHash(1)).toHex(), pin.first)
    const world = await openFoundation(reader.registry, pin)
    const actors = deployedCode.map(({ pkg, codeId }, i) => ({
      pkg,
      codeId,
      address: world.peers[i],
    }))
    const snapshot = await readPages(api, world.at, actors)
    console.log(JSON.stringify({ pin, ...snapshot }))
  } finally {
    reader.close()
  }
}
