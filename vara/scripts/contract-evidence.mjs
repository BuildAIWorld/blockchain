// Reconcile public DEV journals with finalized upload extrinsics. No signing.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { blake2AsHex } from '@polkadot/util-crypto'
import { genesisSlots, specType } from './foundation-deploy.mjs'
import { checkOrigin, checkPolicy } from './project-control.mjs'
import {
  candidateSoloPath,
  verifyOrigins,
  defaults,
  hard,
  limitsType,
  reader,
} from './contract-release.mjs'
import { surveyTiming } from './survey.mjs'
import { onDev } from './chain.mjs'
import live from './game-dev-v44-solo.json' with { type: 'json' }
import reviewed from './foundation-contracts-v45.json' with { type: 'json' }

async function evidence(ctx) {
  const { api } = ctx
  const count = 11
  const first = (await api.rpc.chain.getBlockHash(1)).toHex()
  const journal = JSON.parse(readFileSync(candidateSoloPath, 'utf8'))
  const { at, abiHash, transitions } = journal
  const { pin, peers } = journal
  assert.equal(first, live.block)
  assert.equal(journal.first, first)
  assert(journal.verified && pin.control)
  assert.deepEqual(journal.control, pin.control)
  assert.deepEqual(pin.codes, journal.codes)
  assert.deepEqual(pin.survey, surveyTiming(journal.survey))
  assert.deepEqual(pin.centers, journal.centers)
  assert.deepEqual(peers, pin.codes.map(code => blake2AsHex(Buffer.concat([
    Buffer.from('program_from_user'), Buffer.from(code.slice(2) + pin.root.origin.slice(2), 'hex')
  ]))))
  assert.equal(pin.block, first)
  assert.deepEqual(transitions, [])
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
  const { read, encode, usage } = reader(ctx, peers, reviewed)
  const descriptor = await read(
    0,
    'Directory.Descriptor',
    '(' + specType + ',H256,[H256;11],u16,u16,(u32,u64))',
    '',
    at,
  )
  const [spec, world, registered, required, accepted, clock] = descriptor
  assert.deepEqual(spec.slice(0, 6), [
    pin.network,
    journal.nonce,
    pin.codes,
    pin.root.project,
    [pin.root.charter.founder, pin.root.charter.committee],
    abiHash,
  ])
  assert.deepEqual([world, registered, required, accepted], [pin.root.origin, peers, 2047, 2047])
  assert.deepEqual(spec[9], genesisSlots(pin.centers))
  assert.deepEqual(spec[10], pin.survey)
  const body = encode(specType, spec)
  assert.equal(
    blake2AsHex(Buffer.concat([Buffer.from('MAW/World/v6'), Buffer.from(body, 'hex')])),
    world,
  )
  assert(clock[0] > 0 && clock[1] > 0)
  for (let role = 1; role < count; role++) {
    assert.deepEqual(
      await read(role, 'Registration.Descriptor', '(H256,u8,H256,(u32,u64))', '', at),
      [world, role, peers[0], clock],
    )
  }
  const mandate = await read(
    7,
    'Governance.Mandate',
    'Option<(H256,[H256;2],H256,H256,u32,u8,u32,H256,u32)>',
    '',
    at,
  )
  assert.deepEqual(mandate.slice(0, 6), [...spec[4], peers[8], spec[4][0], 1, 1])
  // Check authority in the activated state without submitting extra transactions.
  const denied = async (actor, role, key, params) => {
    const meta = reviewed[role]
    const head = meta.headers[key]
    const result = await ctx.ws.send('gear_calculateReplyForHandle', [
      actor,
      peers[role],
      head + params,
      60000000000,
      0,
      at,
    ])
    assert.equal(result.code.Success, 'Manual')
    const service = meta.services.indexOf(key.split('.')[0])
    assert.equal(result.payload, head.slice(0, 30) + service.toString(16).padStart(2, '0') + '0000')
  }
  const update = (values) => encode('(u32,u32,' + limitsType + ')', [1, clock[0] + 100, values])
  const founder = mandate[0]
  const officers = []
  const initial = [1, 0, 0, '0x' + '00'.repeat(32), defaults]
  assert.deepEqual(await usage(at), [hard, initial, null, initial, 0, 0])
  assert.deepEqual(mandate[1], Array(2).fill('0x' + '00'.repeat(32)))
  assert.equal(pin.control.creator, founder)
  checkOrigin(api, pin.control)
  const [rows] = await view.query.proxy.proxies(pin.control.pure)
  checkPolicy(rows, founder, null, true)
  for (const role of ['01', '02']) {
    const office = await read(
      7,
      'Offices.Current',
      'Option<(H256,u32,Option<u64>,u64)>',
      role,
      at,
    )
    assert.deepEqual(office.slice(0, 3), [founder, 1, null])
    officers.push(office)
  }
  const vault = await read(
    10,
    'Vault.Summary',
    '(H256,u128,u128,u128,u128,u128,u128,u128)',
    '',
    at,
  )
  assert.equal(vault[0], founder)
  await denied(
    pin.root.project,
    7,
    'Governance.UpdateLimits',
    update([10, 32, 4, 4, 128]),
  )
  for (const values of [
    [21, 64, 8, 12, 256],
    [20, 64, 8, 1025, 4096],
    [20, 64, 8, 1024, 4097],
    [20, 64, 8, 0, 256],
    [20, 64, 8, 12, 0],
  ])
    await denied(founder, 7, 'Governance.UpdateLimits', update(values))
  await denied(
    founder,
    4,
    'WorldExploration.UpdateLimits',
    founder.slice(2) + update([10, 32, 4, 4, 128]),
  )
  const uploads = []
  for (let n = end; n > pin.control.block && uploads.length < count; n--) {
    const hash = await api.rpc.chain.getBlockHash(n)
    const { block } = await api.rpc.chain.getBlock(hash)
    for (const tx of block.extrinsics) {
      const calls = api.tx.utility.batchAll.is(tx.method) ? tx.method.args[0] : [tx.method]
      for (const call of calls) {
        const reuse = api.tx.gear.createProgram.is(call)
        if (!reuse && !api.tx.gear.uploadProgram.is(call)) continue
        const [code, salt, init] = call.args
        if (salt.toHex() !== pin.root.origin) continue
        assert(tx.isSigned && tx.signer.type === 'Id')
        assert.equal(tx.signer.value.toHex(), founder)
        const codeId = reuse ? code.toHex() : blake2AsHex(code.toU8a(true))
        const role = pin.codes.indexOf(codeId)
        assert(role >= 0)
        assert.equal(init.toHex(), reviewed[role].headers['Program.New'] + body)
        const address = peers[role]
        const active = (await view.query.gearProgram.programStorage(address)).toJSON()?.active
        assert.equal(active?.codeId, codeId)
        const instrumented = (await view.query.gearProgram.instrumentedCodeStorage(codeId)).unwrap()
          .bytes.length
        assert(instrumented <= limit)
        uploads.push({
          role,
          reuse,
          address,
          codeId,
          instrumented,
          height: n,
          block: hash.toHex(),
          tx: tx.hash.toHex(),
        })
      }
    }
  }
  uploads.sort((a, b) => a.role - b.role)
  assert.deepEqual(
    uploads.map((p) => p.role),
    Array.from({ length: count }, (_, i) => i),
  )
  assert.equal(pin.abi, 45)
  assert.equal(pin.deployment, pin.abi)
  assert.equal(pin.birth, peers[3])
  assert.deepEqual(pin.root.charter.bond, [peers[8], pin.codes[8]])
  assert.equal(pin.control.pure, pin.root.project)
  return {
    network: pin.network,
    first,
    at,
    world: pin.root.origin,
    survey: pin.survey,
    abi: pin.abi,
    abiHash,
    limit,
    clock,
    mandate,
    uploads,
    officers,
    signer: founder,
    control: pin.control,
    origins: await verifyOrigins({ read, encode }, at, pin.centers, pin.survey),
    transitions,
  }
}
if (import.meta.main) {
  assert.deepEqual(process.argv.slice(2), ['--solo'])
  await onDev(async (ctx) => {
    const game = await evidence(ctx)
    console.log(JSON.stringify({ game }, null, 2))
  })
}
