import { readFileSync, writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { blake2AsHex, blake2AsU8a } from '@polkadot/util-crypto'
import { u8aToHex } from '@polkadot/util'
import { onDev, submit } from './chain.mjs'
import { genesisHeaders as h } from '../dist/genesisHeaders.js'
import { birthHeaders as bh } from '../dist/birthHeaders.js'
import { query, unit } from '../dist/registry.js'
import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
import { interfaces, readProtocol, receiptV9, pageV9 } from '../dist/protocol.js'
import {
  deploymentVersion,
  worldOrigin,
  wildernessProgram as previous,
} from '../dist/genesisDeployment.js'
import { activeControl, setup, verify } from './project-control.mjs'
import { snapshot } from './resident-snapshot.mjs'
const migrate = process.argv.includes('--migrate-v3')
  ? 3
  : process.argv.includes('--migrate-v4')
    ? 4
    : process.argv.includes('--migrate-v5')
      ? 5
      : 0
const smoke = process.argv.includes('--smoke')
await onDev(async (ctx) => {
  const { api, ws, alice, operator, aurora, solara } = ctx
  const wasm = readFileSync(
    (process.env.CARGO_TARGET_DIR || 'contracts/genesis/target') +
      '/wasm32v1-none/release/world_genesis.wasm',
  )
  const birthWasm = readFileSync(
    (process.env.CARGO_TARGET_DIR || 'contracts/birth/target') +
      '/wasm32v1-none/release/world_birth.wasm',
  )
  const owner = u8aToHex(alice.publicKey),
    dev = u8aToHex(operator.publicKey)
  const head = async () => (await api.rpc.chain.getFinalizedHead()).toHex()
  const source = { api, ws, owner, program: previous }
  const imported =
    migrate && !smoke ? await snapshot(source, await head(), dev, migrate) : undefined
  const active = !migrate && !(await api.query.gearProgram.programStorage(previous)).isNone
  const current = active
    ? await query(
        source,
        interfaces(deploymentVersion).calls.Config,
        await head(),
        '(u32,u64,Vec<u64>,u128,u128,u32,u32,u8,H256)',
      ).catch(() => null)
    : null
  if (active && (!current || current[8] === dev))
    throw Error(
      'Existing legacy DEV deployment. Use the matching --migrate-v3, --migrate-v4 or --migrate-v5 for untouched terrain.',
    )
  const { control } = active ? await activeControl(ctx) : await setup(ctx)
  const project = control.pure
  if (active) {
    assert.equal(current[8], project, 'Active world has a different recipient')
    if (deploymentVersion === 9) await readProtocol(source, await head(), worldOrigin)
    if (!smoke) {
      console.log('Using active DEV resident collection', previous, 'Pure Proxy', project)
      return
    }
  }
  const data = imported?.bytes ?? new Uint8Array()
  const initSnapshot = u8aToHex(api.createType('Vec<u8>', Array.from(data)).toU8a()).slice(2)
  const network = api.genesisHash.toHex()
  const salt = smoke
    ? randomBytes(32)
    : blake2AsU8a(
        Buffer.concat([
          Buffer.from('MyAIWorld/Residents/9'),
          (await api.rpc.chain.getBlockHash(1)).toU8a(),
          Buffer.from(project.slice(2), 'hex'),
          blake2AsU8a(wasm),
          blake2AsU8a(birthWasm),
          blake2AsU8a(data),
        ]),
      )
  const address = (bytes) =>
    blake2AsHex(Buffer.concat([Buffer.from('program_from_user'), blake2AsU8a(bytes), salt]))
  const program = address(wasm),
    birth = address(birthWasm)
  const reg = { api, ws, program, owner }
  const read = async (payload, type) => query(reg, payload, await head(), type)
  for (const [id, code, init] of [
    [
      program,
      wasm,
      h.New +
        project.slice(2) +
        birth.slice(2) +
        bh.Seal.slice(2) +
        initSnapshot +
        network.slice(2),
    ],
    [birth, birthWasm, bh.New + program.slice(2) + h.Enroll.slice(2)],
  ]) {
    if (!(await api.query.gearProgram.programStorage(id)).isNone) continue
    const events = await submit(
      api.tx.gear.uploadProgram(u8aToHex(code), u8aToHex(salt), init, 50000000000, 0, true),
      alice,
    )
    assert(events.some((e) => e.method === 'MessageQueued' && e.data[2].toHex() === id))
  }
  const config = await read(h.Config, '(u32,u64,Vec<u64>,u128,u128,u32,u32,u8,H256)')
  console.log('DEV · Wilderness', program, config)
  assert.equal(config[8], project)
  const census = () => read(h.Census, '(H256,u64,u64,u16)')
  const [bound, , habitable, schema] = await census()
  assert.equal(bound, birth)
  assert.equal(schema, 6)
  const protocol = await readProtocol(reg, await head(), program)
  const version = protocol.rules.version
  console.log('DEV · World', protocol.world, 'rules', version)
  assert.deepEqual(
    await query({ ...reg, program: birth }, bh.Binding, await head(), '(H256,H128,u32)'),
    [program, h.Enroll, 24],
  )
  console.log('DEV · Birth', birth)
  const [fee, origins] = await read(h.BirthRules, '(u128,Vec<u64>)')
  assert.equal(BigInt(fee), unit)
  assert.equal(BigInt(await read(h.HandoverFee, 'u128')), unit)
  assert.equal(origins.length, 12)
  if (!smoke) {
    if (imported) {
      await imported.verify(reg, h, await head(), project)
      assert.deepEqual(
        (await snapshot(source, await head(), dev, migrate)).bytes,
        data,
        'Source changed during deployment',
      )
    }
    await verify(ctx, control)
    writeFileSync(
      'sdk/genesisDeployment.ts',
      `// Local Gear only. Generated by npm run vara:genesis.
export const wildernessProgram =
  '${program}'
export const projectAccount = '${project}'
export const projectOrigin = { block: ${control.block}, index: ${control.index} } as const
export const deploymentVersion: number = 9
export const worldOrigin = '${program}'
`,
    )
    return
  }
  const status = () =>
    read(
      h.Status + owner.slice(2),
      '(u32,u32,u32,u64,u128,u64,Vec<u64>,Option<(u32,Vec<u64>,u128)>)',
    )
  const plots = () => read(h.Page + '0000000000000000', pageV9)
  const token = (pair) => (pair === alice ? 1 : pair === aurora ? 2 : 3)
  const encode = (type, data) => u8aToHex(api.createType(type, data).toU8a()).slice(2)
  const controller = (id) => read(h.Controller + encode('u64', id), 'Option<(H256,u64)>')
  const send = (pair, header, type, data, value, epoch = 1, rules = version) =>
    submit(
      api.tx.gear.sendMessage(
        program,
        header + encode(type, data) + encode('(u64,u32)', [epoch, rules]),
        48000000000,
        value,
        true,
      ),
      pair,
    )
  const receipt = (pair, nonce) =>
    read(
      h.Receipt +
        u8aToHex(pair.publicKey).slice(2) +
        u8aToHex(api.createType('u128', nonce).toU8a()).slice(2),
      receiptV9,
    )
  const territory = await read(h.Territory, '(u32,u64,u32,u64)')
  assert.equal(territory[1], 65536)
  const initial = await plots()
  assert.equal(config[2].length, 12)
  assert.equal(initial.length, 108)
  assert(initial.every((p) => p[3] && p[7] === 0))
  assert(config[2].every((id) => initial.some((p) => p[0] === id)))
  const plains = (rows) => rows.filter((p) => p[4] === 1 || p[4] === 2)
  const flat = plains(initial)
  assert.equal(habitable, flat.length)
  const site = flat[0][0]
  const region = config[2].findIndex((id) => Math.abs(id - site) <= 257)
  assert.ok(region >= 0)
  const c = config[2][region]
  const funds = async () =>
    (await (await api.at(await head())).query.system.account(project)).data.free.toBigInt()
  const projectStart = await funds()
  const sealed = async () =>
    BigInt(await query({ ...reg, program: birth }, bh.Sealed, await head(), 'u128'))
  const birthType = '(u128,u64,Text,u32,u8,u32)'
  const born = (pair, nonce, tile, name, payment = fee) =>
    submit(
      api.tx.gear.sendMessage(
        birth,
        bh.Born + encode(birthType, [nonce, tile, name, 24, 0, version]),
        65000000000,
        payment,
        true,
      ),
      pair,
    )
  const handover = (pair, nonce, action, to, ticket, id = 2, value = action === 7 ? unit : 0n) =>
    send(pair, h.Handover, '(u128,u8,u64,H256,u64)', [nonce, action, id, to, ticket], value)
  if (process.argv.includes('--fees')) {
    const target = u8aToHex(aurora.publicKey)
    await born(alice, 1, site, 'Fee test')
    assert.equal(BigInt((await receipt(alice, 1))[4]), unit)
    assert.equal(await sealed(), unit / 2n)
    assert.equal((await funds()) - projectStart, unit / 2n)
    console.log('PASS birth split')
    await handover(alice, 2, 7, target, 0, 1, unit / 2n)
    assert.equal(BigInt((await receipt(alice, 2))[5]), unit / 2n)
    await handover(alice, 3, 7, target, 0, 1)
    assert.equal((await receipt(alice, 3))[1], 1)
    assert.deepEqual(await controller(1), [owner, 1])
    assert.equal(await sealed(), unit / 2n)
    assert.equal((await funds()) - projectStart, unit / 2n)
    console.log('PASS escrow and wrong amount refund')
    await handover(aurora, 4, 10, target, 1, 1)
    assert.equal(BigInt((await receipt(alice, 3))[5]), unit)
    assert.equal((await funds()) - projectStart, unit / 2n)
    assert.deepEqual(await controller(1), [owner, 1])
    console.log('PASS decline refund')
    await handover(alice, 5, 7, target, 0, 1)
    await handover(aurora, 6, 8, target, 2, 1)
    assert.equal((await receipt(aurora, 6))[1], 2)
    assert.equal(BigInt((await receipt(aurora, 6))[4]), 0n)
    assert.equal(BigInt((await receipt(alice, 5))[4]), unit)
    assert.equal((await funds()) - projectStart, unit)
    assert.equal(await sealed(), unit)
    assert.equal(await read(h.OwnerOf + '0100000000000000', 'H256'), target)
    console.log('PASS transfer split, no receiver fee, new owner')
    assert.deepEqual(await controller(1), [target, 2])
    const identity = (kind, id) =>
      read(h.ObjectId + encode('(u8,u64)', [kind, id]), 'Option<(H256,H256,u8,u64)>')
    assert.deepEqual(await identity(1, 1), [network, program, 1, 1])
    assert.deepEqual(await identity(2, site), [network, program, 2, site])
    assert.equal(await identity(255, 1), null)
    const prior = await funds()
    for (const [nonce, epoch, rules] of [
      [8, 1, version],
      [9, 2, version + 1],
    ]) {
      await send(aurora, h.Buy, '(u128,u64,Vec<u64>)', [nonce, 1, [site]], unit, epoch, rules)
      const result = await receipt(aurora, nonce)
      assert.equal(result[1], 0)
      assert.equal(BigInt(result[5]), unit)
      assert.equal(result[6], version)
    }
    assert.equal(await funds(), prior)
    console.log('PASS stale controller and wrong rules rejected')
    await send(aurora, h.Buy, '(u128,u64,Vec<u64>)', [7, 1, [site]], unit, 2)
    assert.equal((await receipt(aurora, 7))[1], 2)
    assert.deepEqual((await plots()).find((p) => p[0] === site)[2], [target, 1])
    assert.equal((await funds()) - prior, unit / 2n)
    assert.equal(BigInt((await status())[4]), unit / 2n)
    console.log('PASS land sale split to Pure Proxy and locked balance')
    const permitted = (wallet, epoch, action) =>
      read(
        h.CanAct +
          encode('(H256,(u8,u64),(u64,u32),u8)', [wallet, [1, 1], [epoch, version], action]),
        'bool',
      )
    assert.equal(await permitted(owner, 1, 2), false)
    assert.equal(await permitted(target, 2, 2), true)
    assert.equal(await permitted(target, 2, 255), false)
    for (const kind of [0, 1]) {
      await send(
        aurora,
        h.Harvest,
        '(u128,u64,u64,u8,u32,u32)',
        [10 + kind, 1, site, kind, flat[0][5 + kind], 2 - kind],
        0,
        2,
      )
      assert.equal((await receipt(aurora, 10 + kind))[1], 2)
    }
    await send(aurora, h.PrepareLand, '(u128,u64,u64)', [12, 1, site], 0, 2)
    assert.equal((await plots()).find((p) => p[0] === site)[9], true)
    await send(aurora, h.Register, '(u128,u64,u32,Vec<u64>)', [13, 1, 1, [c + 2]], unit / 100n, 2)
    for (let i = 0; i < 40 && (await status())[1] === 1; i++) await wait(2000)
    const settled = await receipt(aurora, 13)
    assert.equal(settled[1], 2)
    assert.equal(settled[6], version)
    assert.deepEqual((await plots()).find((p) => p[0] === c + 2)[1], [target, 1])
    console.log('PASS controller authority, harvest, preparation and discovery with pinned rules')
    return
  }
  const person = () =>
    read(h.Resident + owner.slice(2), 'Option<(u64,u64,u32,u64,H256,Text,u32,u8)>')
  await send(alice, h.Buy, '(u128,u64,Vec<u64>)', [71, 1, [c]], unit)
  assert.equal((await receipt(alice, 71))[1], 0)
  await born(alice, 70, c, 'No fee', 0)
  assert.equal(await person(), null)
  await born(alice, 72, c + 2, 'Test')
  assert.equal(await person(), null)
  assert.equal(BigInt((await receipt(alice, 72))[5]), BigInt(fee))
  const ridge = initial.find((p) => p[4] >= 3)
  if (ridge) {
    await born(alice, 76, ridge[0], 'Highland')
    assert.equal(await person(), null)
    assert.equal(BigInt((await receipt(alice, 76))[5]), BigInt(fee))
  }
  await born(alice, 73, site, '星辰')
  const record = await person()
  console.log('resident', record)
  assert.equal(record[0], 1)
  assert.equal(record[1], site)
  assert.deepEqual(record.slice(5), ['星辰', 24, 0])
  assert.equal((await receipt(alice, 73))[1], 2)
  await born(alice, 74, flat[1][0], 'Other')
  assert.deepEqual(await person(), record)
  await born(aurora, 75, site, 'Robin')
  assert.equal((await census())[1], 2)
  assert.equal(BigInt((await receipt(alice, 73))[4]), BigInt(fee))
  assert.equal(BigInt((await receipt(alice, 74))[5]), BigInt(fee))
  assert.equal((await funds()) - projectStart, BigInt(fee))
  assert.equal(await sealed(), BigInt(fee))
  assert.equal((await read(h.BirthRules, '(u128,Vec<u64>)'))[1][region], 2)
  const before = await funds()
  const ids = [c - 2, c + 2, c - 512, c + 512]
  await send(alice, h.Register, '(u128,u64,u32,Vec<u64>)', [1, 1, 1, ids], (4n * unit) / 100n)
  await send(aurora, h.Register, '(u128,u64,u32,Vec<u64>)', [1, 2, 1, [ids[0]]], unit / 100n)
  let s = await status()
  console.log('registered', s)
  for (let i = 0; i < 40 && s[1] === 1; i++) {
    await wait(2000)
    s = await status()
  }
  console.log('settled', s)
  assert.equal(s[3], 112)
  assert.equal(BigInt(s[4]), (4n * unit) / 100n)
  const a = await receipt(alice, 1),
    b = await receipt(aurora, 1)
  assert.equal(a[1], 2)
  assert.equal(b[1], 2)
  assert.equal(a[3].length + b[3].length, 4)
  assert.equal(BigInt(a[5]) + BigInt(b[5]), unit / 100n)
  assert.ok(await read(h.Evidence + '01000000', 'Option<([u8;32],u32)>'))
  let nonce = 2
  const buy = (who, id) =>
    send(who, h.Buy, '(u128,u64,Vec<u64>)', [nonce++, token(who), [id]], unit)
  const offer = (await plots()).find((p) => p[3] && a[3].includes(p[0]))
  if (offer) {
    await buy(aurora, offer[0])
    assert.equal((await status())[5], 0)
    await buy(alice, offer[0])
    assert.equal((await plots()).find((p) => p[0] === offer[0])[2][0], owner)
  }
  await buy(aurora, c)
  assert.equal((await plots()).find((p) => p[0] === c)[2][0], u8aToHex(aurora.publicKey))
  s = await status()
  assert.equal(BigInt(s[4]), (4n * unit) / 100n + (BigInt(s[5]) * unit) / 2n)
  assert.equal((await funds()) - before, (BigInt(s[5]) * unit) / 2n)
  const plot = async () => (await plots()).find((p) => p[0] === c)
  const stock = (await plot())[5]
  const harvest = (pair, n, kind, remaining, qty) =>
    send(pair, h.Harvest, '(u128,u64,u64,u8,u32,u32)', [n, token(pair), c, kind, remaining, qty], 0)
  await harvest(alice, 10, 0, stock, 2)
  assert.equal((await receipt(alice, 10))[1], 0)
  await harvest(aurora, 10, 0, stock, 2)
  await harvest(aurora, 10, 0, stock - 2, 1)
  assert.equal((await plot())[5], stock - 2)
  await harvest(aurora, 11, 1, (await plot())[6], 1)
  const prepare = (pair, n) => send(pair, h.PrepareLand, '(u128,u64,u64)', [n, token(pair), c], 0)
  await prepare(alice, 12)
  assert.equal((await plot())[9], false)
  await prepare(aurora, 12)
  assert.equal((await plot())[9], true)
  await prepare(aurora, 13)
  assert.equal((await receipt(aurora, 13))[1], 0)
  assert.equal((await receipt(aurora, 12))[1], 2)
  assert.deepEqual(
    await read(h.Inventory + u8aToHex(aurora.publicKey).slice(2), '(u64,u64,u64)'),
    [2, 0, 0],
  )
  const supply = await read(h.Supply, 'Vec<(u64,u64,u64,u64,u64)>')
  for (const [total, pool, ground, stock, spent] of supply)
    assert.equal(total, pool + ground + stock + spent)
  assert.deepEqual(
    supply.map((row) => row[4]),
    [2, 1],
  )
  if (site !== c) await buy(aurora, site)
  const revealed = await plots()
  const title = () => plots().then((rows) => rows.find((p) => p[0] === site)[2][0])
  assert.equal(await title(), u8aToHex(aurora.publicKey))
  const count = plains(revealed).length
  assert.equal((await census())[2], count)
  await born(solara, 77, site, 'Guest')
  assert.equal((await receipt(solara, 77))[1], 2)
  assert.equal(await title(), u8aToHex(aurora.publicKey))
  assert.deepEqual((await census()).slice(1), [3, count, 5])
  console.log('PASS private birthplace', site, 'eligible plains', count)
  // Test the full bundle in this isolated smoke world. Never touch the active deployment.
  const id2 = '0200000000000000'
  const bob = u8aToHex(aurora.publicKey)
  const balance = (who) => read(h.BalanceOf + who.slice(2), 'u64')
  const metadata = () =>
    read(h.TokenMetadata + id2, 'Option<(H256,H256,H256,(u64,u64,u32,u64,H256,Text,u32,u8))>')
  const original = await metadata()
  assert.equal(original[0], bob)
  await harvest(aurora, 91, 0, (await plot())[5], 1)
  await handover(aurora, 92, 7, owner, 0)
  assert.equal((await receipt(aurora, 92))[1], 0)
  await handover(aurora, 93, 7, dev, 0)
  assert.equal((await receipt(aurora, 93))[1], 1)
  const inbox = await read(
    h.Handovers + dev.slice(2),
    '(u64,bool,Option<(u64,H256,H256,u64,u32)>,Vec<(u64,H256,H256,u64,u32)>,u32)',
  )
  assert.deepEqual(inbox[3][0].slice(0, 4), [2, bob, dev, 1])
  await harvest(aurora, 94, 0, (await plot())[5], 1)
  assert.equal((await receipt(aurora, 94))[1], 0)
  await handover(alice, 95, 8, dev, 1)
  assert.equal((await receipt(alice, 95))[1], 0)
  await handover(operator, 96, 8, dev, 1)
  assert.equal((await receipt(operator, 96))[1], 2)
  assert.equal(BigInt((await receipt(aurora, 93))[4]), unit)
  assert.equal(await sealed(), 2n * unit)
  assert.equal(await balance(bob), 0)
  assert.equal(await balance(dev), 1)
  assert.equal(await read(h.OwnerOf + id2, 'H256'), dev)
  assert.deepEqual(await metadata(), original)
  assert.equal(await title(), dev)
  assert.equal((await plot())[9], true)
  assert.equal((await read(h.Inventory + dev.slice(2), '(u64,u64,u64)'))[1], 1)
  assert.equal((await read(h.Inventory + bob.slice(2), '(u64,u64,u64)'))[1], 0)
  await harvest(aurora, 97, 0, (await plot())[5], 1)
  assert.equal((await receipt(aurora, 97))[1], 0)
  await send(
    operator,
    h.Harvest,
    '(u128,u64,u64,u8,u32,u32)',
    [98, 2, c, 0, (await plot())[5], 1],
    0,
    2,
  )
  assert.equal((await receipt(operator, 98))[1], 2)
  console.log(
    'PASS resident transfer, immutable provenance, inventory, prepared plot, authorization',
  )
  console.log('PASS', s, supply)
})
