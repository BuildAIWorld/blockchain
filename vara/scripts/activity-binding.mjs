// Historical evidence only. Export finalized upload, activation, ABI and role bindings.
import { readFileSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { onDev } from './chain.mjs'
import { inspectActivity } from './activity-deploy.mjs'
import { beacon } from './beacon.mjs'
import { audit } from './round-audit.mjs'
import old from './foundation-contracts-v32.json' with { type: 'json' }
import { historicalSoloPath as soloPath } from './contract-release.mjs'
const [log, out] = process.argv.slice(2)
assert(log && out)
await onDev(async (ctx) => {
  const { api } = ctx
  const { journal, hash, installed, r } = await inspectActivity(ctx)
  const { pin, peers } = journal
  const view = await api.at(hash)
  const spec =
    '(H256,H256,[H256;11],H256,Option<(H256,[H256;2])>,H256,H128,H128,(u32,u32,u32,u32,u32,u128,u32,u32,u32,u32))'
  const root = await r.read(
    0,
    'Directory.Descriptor',
    '(' + spec + ',H256,[H256;11],u16,u16,(u32,u64))',
    '',
    hash,
  )
  assert.deepEqual(root.slice(1, 5), [pin.root.origin, peers, 2047, 2047])
  assert.deepEqual(root[0][2], pin.codes)
  assert.equal(root[0][5], journal.abiHash)
  const terms = await r.read(
    4,
    'Settlement.RuleByVersion',
    'Option<(u32,u32,H256,H256,(u128,u128,u128,u128,u128),(u16,u16,u16,u16,u16),(u32,u32,u32,u32,u32))>',
    r.encode('u32', 1),
    hash,
  )
  const deployment = []
  for (const [, label, h] of readFileSync(log, 'utf8').matchAll(
    /^Finalized (\S+) (0x[0-9a-f]{64})$/gm,
  )) {
    const { block } = await api.rpc.chain.getBlock(h)
    const n = block.header.number.toNumber()
    assert.equal((await api.rpc.chain.getBlockHash(n)).toHex(), h)
    assert(n <= (await api.rpc.chain.getHeader(hash)).number.toNumber())
    const a = await api.at(h)
    const events = (await a.query.system.events()).map((e) => e.event)
    const tx = block.extrinsics.filter((e) => e.isSigned)
    assert.equal(tx.length, 1)
    assert(events.some((e) => e.method === 'ExtrinsicSuccess'))
    if (label.startsWith('0x'))
      assert.equal(
        (await a.query.gearProgram.programStorage(label)).toJSON().active.codeId,
        pin.codes[peers.indexOf(label)],
      )
    deployment.push({
      label,
      n,
      hash: h,
      tx: tx[0].hash.toHex(),
      method: tx[0].method.method,
      events: events
        .filter((e) => ['gear', 'transactionPayment'].includes(e.section))
        .map((e) => [e.method, e.data.toJSON()]),
    })
  }
  assert.deepEqual(
    deployment.map((d) => d.label),
    [...peers, 'attest', 'activate', 'initial-stock'],
  )
  const previous = JSON.parse(readFileSync(soloPath))
  const legacy = await audit(ctx, true)
  assert.equal(legacy.world, previous.pin.root.origin)
  for (const [role, p] of previous.peers.entries()) {
    assert(!peers.includes(p))
    assert.equal(
      (await view.query.gearProgram.programStorage(p)).toJSON().active.codeId,
      old[role].codeId,
    )
  }
  writeFileSync(
    out,
    JSON.stringify(
      {
        journal,
        hash,
        installed,
        beacon,
        root,
        terms,
        deployment,
        legacy: { ...legacy, peers: previous.peers, codes: previous.pin.codes },
      },
      null,
      2,
    ) + '\n',
    { flag: 'wx' },
  )
  console.log(deployment.length, root[5], terms[6], legacy.rounds.length, legacy.plots)
})
