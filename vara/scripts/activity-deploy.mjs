// BC-0622. This entry point has no path to the solo signer or SDK pins.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { blake2AsHex } from '@polkadot/util-crypto'
import { onDev } from './chain.mjs'
import { beacon as originalBeacon, verifier37, verify } from './beacon.mjs'
import { checkAdditions } from './foundation-abi.mjs'
import {
  activityPath,
  diffusionPath,
  parallelPath,
  deployCheck,
  artifacts,
  reader,
} from './contract-release.mjs'
import latest from './foundation-contracts-v38.json' with { type: 'json' }
import current from './foundation-contracts-v37.json' with { type: 'json' }
import legacy from './foundation-contracts-v33.json' with { type: 'json' }
import previous from './game-dev-v32-solo.json' with { type: 'json' }

export async function inspectActivity(ctx, version = 33) {
  assert([33, 37, 38].includes(version))
  const lock = version === 38 ? latest : version === 37 ? current : legacy
  const beacon = version >= 37 ? verifier37 : originalBeacon
  const journal = JSON.parse(
    readFileSync(version === 38 ? parallelPath : version === 37 ? diffusionPath : activityPath),
  )
  const { pin, peers, first, verified, abiHash } = journal
  const { api } = ctx
  if (version === 33) checkAdditions(lock)
  assert(verified && pin.abi === version && !pin.control && peers.length === 11)
  assert.equal(pin.network, api.genesisHash.toHex())
  assert.equal(first, previous.block)
  assert.equal(pin.block, first)
  assert.equal((await api.rpc.chain.getBlockHash(1)).toHex(), first)
  assert.deepEqual(
    pin.codes,
    lock.map((p) => p.codeId),
  )
  assert.equal(abiHash, blake2AsHex(JSON.stringify(lock.map((p, i) => [i, p.headers]))))
  const r = reader(ctx, peers, lock)
  const hash = await r.at()
  const view = await api.at(hash)
  const installed = []
  for (const [i, code] of [...pin.codes, beacon.codeId].entries()) {
    const actor = i === 11 ? beacon.address : peers[i]
    if (i !== 11)
      assert.equal(
        actor,
        blake2AsHex(
          Buffer.concat([
            Buffer.from('program_from_user'),
            Buffer.from(code.slice(2) + pin.root.origin.slice(2), 'hex'),
          ]),
        ),
      )
    const active = (await view.query.gearProgram.programStorage(actor)).toJSON()?.active
    assert.equal(active?.codeId, code)
    assert.equal(active.state.initialized, null)
    const bytes = (await view.query.gearProgram.instrumentedCodeStorage(code)).unwrap().bytes.length
    assert(bytes <= api.consts.gear.schedule.toJSON().limits.codeLen)
    installed.push(bytes)
    if (i > 0 && i < 11) {
      const [salt, role, root, clock] = await r.read(
        i,
        'Registration.Descriptor',
        '(H256,u8,H256,(u32,u64))',
        '',
        hash,
      )
      assert.deepEqual([salt, role, root], [pin.root.origin, i, peers[0]])
      assert(clock[0] > 0)
    }
  }
  return { journal, hash, installed, r }
}

if (import.meta.main) {
  const version = Number(process.argv[2]?.match(/-(37|38)$/)?.[1] ?? 33)
  const mode = version >= 37 ? process.argv[2].slice(0, -3) : process.argv[2]
  assert(process.argv.length === 3 && ['--deploy', '--inspect'].includes(mode))
  await onDev(async (ctx) => {
    if (version === 33) checkAdditions(legacy)
    if (mode === '--deploy') {
      const balance = (await ctx.api.query.system.account(ctx.alice.publicKey)).data.free.toBigInt()
      assert(balance > 0n)
      console.log('DEV balance before upload', balance.toString())
      if (version >= 37) {
        artifacts(version === 38 ? latest : current)
        await verify(ctx, verifier37)
      }
      await deployCheck(ctx, version)
    }
    const { journal, hash, installed } = await inspectActivity(ctx, version)
    console.log('ABI', version, hash, journal.pin.root.origin, installed)
  })
}
