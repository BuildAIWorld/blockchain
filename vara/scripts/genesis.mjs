import { messageHeaders as conversation } from '../dist/messageHeaders.js'
import { messageCode, verifyMessage, neighborhoodCode } from '../dist/neighborhood.js'
import { bondHeaders } from '../dist/bondHeaders.js'
import { issuedAsset } from '../dist/business.js'
import {
  tradeHeaders as trade,
  atlasHeaders as atlas,
  explorationHeaders as survey,
} from '../dist/genesisHeaders.js'
import { admissionHeaders as admission } from '../dist/worldRegistryHeaders.js'
import { workshopHeaders as craft, productionHeaders as prod } from '../dist/workshopHeaders.js'
import {
  money,
  paymentOrder,
  title as readTitle,
  supply as balances,
  estateOrder,
} from '../dist/assets.js'
import {
  verifyModules,
  emptyAddress,
  lifecycle,
  protection,
  verifyArchive,
} from '../dist/lifecycle.js'
import { readFileSync, writeFileSync } from 'node:fs'
import { createHash, randomBytes } from 'node:crypto'
import { blake2AsHex, blake2AsU8a } from '@polkadot/util-crypto'
import { u8aToHex } from '@polkadot/util'
import { onDev, submit } from './chain.mjs'
import { genesisHeaders as h, residentHeaders as identity } from '../dist/genesisHeaders.js'
import { catalogHeaders as ch } from '../dist/genesisHeaders.js'
import { birthEdition, namespace, typeAt, editionOf } from '../dist/catalog.js'
import { birthHeaders as bh, selectionHeaders as sh } from '../dist/birthHeaders.js'
import { worldRegistryHeaders as rh, skyHeaders } from '../dist/worldRegistryHeaders.js'
import { environmentAt, regionalWeather, climateManifest } from '../dist/climate.js'
import { locate, surfaceAt } from '../dist/surface.js'
import { worldId } from '../dist/worldGrid.js'
import { clockPolicy, genesisScope } from '../dist/worldRegistry.js'
import { query, unit } from '../dist/registry.js'
import assert from 'node:assert/strict'
import { setTimeout as wait } from 'node:timers/promises'
import { readProtocol, receiptV9, pageV9 } from '../dist/protocol.js'
import {
  deploymentVersion,
  registryPin,
  moduleCodes,
  worldOrigin,
  wildernessProgram as previous,
} from '../dist/genesisDeployment.js'
import { activeControl, setup, setupSolo, verify } from './project-control.mjs'
if (process.argv.some((arg) => arg.startsWith('--migrate') || arg === '--legacy')) {
  throw Error(
    'DEV snapshots are no longer imported. Run the ordinary genesis command for a fresh world.',
  )
}
const direct = process.argv.includes('--direct')
if (direct) assert(process.argv.length === 3 && process.env.MAW_DISPOSABLE === process.cwd())
const identityTest = process.argv.includes('--identity')
const registryTest = process.argv.includes('--registry')
const council = process.argv.includes('--council') || process.argv.includes('--council-extra')
if (council) assert.equal(process.argv.length, 3)
const smoke = council || process.argv.includes('--smoke')
const workshop = process.argv.includes('--workshop')
const surveyTest = process.argv.includes('--survey')
const solo = council || process.argv.includes('--solo')
assert(council || !solo || (smoke && process.argv.length === 4), 'Use --smoke --solo only')
const governed = solo || process.argv.includes('--governance')
const integrated = governed || process.argv.includes('--integrated')
const assets = process.argv.includes('--assets')
const rulesTest = process.argv.includes('--rules')
const catalogTest = process.argv.includes('--catalog')
const rehearsal =
  workshop || catalogTest || rulesTest || process.argv.includes('--lifecycle') || assets
assert(!surveyTest || (smoke && !integrated && !rehearsal && !registryTest && !identityTest))
assert(!integrated || (smoke && !rehearsal && !registryTest && !identityTest))
assert(!identityTest || (!rehearsal && !registryTest))
assert(!(rehearsal || registryTest || identityTest) || smoke)
const isolated = solo || process.argv.includes('--isolated')
assert(!isolated || smoke, 'Temporary nodes require --smoke')
const councilCosts = process.argv.includes('--measure-council')
const commuteCosts = process.argv.includes('--measure-move')
const measure = councilCosts || commuteCosts || process.argv.includes('--measure')
const social = direct || (measure && !councilCosts)
if (measure) assert(isolated && smoke && !solo && process.argv.length === 5)
const directPort = process.env.MAW_DIRECT_ALT === '1' ? 19946 : 19945
const run = direct
  ? (fn) => onDev(fn, directPort)
  : council
    ? (await import('./council-node.mjs')).councilNode
    : isolated
      ? (await import('./project-node.mjs')).withProjectNode
      : onDev
await run(async (ctx) => {
  const { api, ws, alice, operator, aurora, solara } = ctx
  // Fresh --dev --tmp chains can start with just Alice and Bob funded.
  // Only isolated smoke tests use these public local signers.
  if (smoke && !solo) {
    const topUps = []
    for (const pair of [aurora, solara, operator]) {
      const { data } = await api.query.system.account(pair.publicKey)
      const shortfall = 100n * unit - data.free.toBigInt()
      if (shortfall > 0n) topUps.push(api.tx.balances.transferKeepAlive(pair.publicKey, shortfall))
    }
    if (topUps.length) await submit(api.tx.utility.batchAll(topUps), alice)
  }
  const profile = social ? 'social' : workshop ? 'workshop' : rehearsal ? 'rehearsal' : 'release'
  const deployment = social || profile === 'release' ? 23 : 20
  const wasm = readFileSync(
    (process.env.CARGO_TARGET_DIR || 'contracts/legacy/genesis/target') +
      '/wasm32v1-none/' +
      profile +
      '/world_genesis.opt.wasm',
  )
  if (social) assert.equal(blake2AsHex(wasm), neighborhoodCode)
  const rootWasm = readFileSync(
    (process.env.CARGO_TARGET_DIR || 'contracts/legacy/world-registry-v26/target') +
      '/wasm32v1-none/release/world_registry.wasm',
  )
  const birthWasm = readFileSync(
    (process.env.CARGO_TARGET_DIR || 'contracts/legacy/birth/target') +
      '/wasm32v1-none/release/world_birth.wasm',
  )
  const owner = u8aToHex(alice.publicKey),
    dev = u8aToHex(operator.publicKey)
  const head = async () => (await api.rpc.chain.getFinalizedHead()).toHex()
  // Reuse a deployment only when all three binaries and the intended world match.
  // Old DEV programs stay untouched and cannot supply the new world's state.
  const active =
    !smoke &&
    !direct &&
    deploymentVersion === deployment &&
    registryPin?.origin === previous &&
    registryPin.code === blake2AsHex(rootWasm) &&
    moduleCodes.length === 2 &&
    moduleCodes[0] === blake2AsHex(wasm) &&
    moduleCodes[1] === blake2AsHex(birthWasm) &&
    !(await api.query.gearProgram.programStorage(previous)).isNone
  const { control } = active
    ? await activeControl(ctx)
    : solo || measure
      ? await setupSolo(ctx)
      : await setup(ctx)
  const project = control.pure
  if (active) {
    const source = { api, ws, owner, program: previous, deployment, root: registryPin }
    const at = await head()
    assert.equal(worldOrigin, previous)
    assert.equal(registryPin.project, project)
    const [issuer] = await query(source, h.Census, at, '(H256,u64,u64,u16)')
    await verifyModules(source, at, issuer, moduleCodes)
    await readProtocol(source, at, worldOrigin, deployment)
    console.log('Using matching DEV world', previous, 'Pure Proxy', project)
    return
  }
  const network = api.genesisHash.toHex()
  const deployNonce = smoke
    ? randomBytes(32)
    : blake2AsU8a(
        Buffer.concat([
          Buffer.from('MyAIWorld/Residents/' + deployment),
          (await api.rpc.chain.getBlockHash(1)).toU8a(),
          Buffer.from(project.slice(2), 'hex'),
          blake2AsU8a(wasm),
          blake2AsU8a(birthWasm),
          blake2AsU8a(rootWasm),
        ]),
      )
  const codes = [blake2AsHex(wasm), blake2AsHex(birthWasm)]
  const roles = rehearsal ? [u8aToHex(solara.publicKey), dev] : [emptyAddress, emptyAddress]
  const encode = (type, data) => u8aToHex(api.createType(type, data).toU8a()).slice(2)
  const workshopCode =
    integrated || workshop || councilCosts
      ? readFileSync(
          (process.env.CARGO_TARGET_DIR || 'contracts/workshop/target') +
            '/wasm32v1-none/release/world_workshop.wasm',
        )
      : null
  const manifest = blake2AsHex('MAW/workshop/1:wood=2;cap=2;cycle=10;units=32')
  const bondCode =
    governed || councilCosts
      ? readFileSync(
          (process.env.CARGO_TARGET_DIR || 'contracts/voting-bond/target') +
            '/wasm32v1-none/release/world_voting_bond.wasm',
        )
      : null
  const charter =
    governed || councilCosts
      ? [
          solo ? owner : dev,
          solo ? [emptyAddress, emptyAddress] : [owner, u8aToHex(aurora.publicKey)],
          blake2AsHex(workshopCode),
          blake2AsHex(bondCode),
        ]
      : null
  const list = integrated && !governed ? [[blake2AsHex(workshopCode), manifest, [2, 0], 2]] : []
  const inputs =
    [...codes, blake2AsHex(rootWasm), project, ...roles].map((k) => k.slice(2)).join('') +
    encode('Vec<(H256,H256,[u64;2],u64)>', list) +
    encode('Option<(H256,[H256;2],H256,H256)>', charter)
  const rootArgs = network.slice(2) + u8aToHex(deployNonce).slice(2) + inputs
  const salt = blake2AsU8a(
    Buffer.concat([
      Buffer.from('MAW/World/v2'),
      deployNonce,
      Buffer.from(network.slice(2) + inputs, 'hex'),
    ]),
  )
  const address = (bytes, seed = salt) =>
    blake2AsHex(Buffer.concat([Buffer.from('program_from_user'), blake2AsU8a(bytes), seed]))
  const program = address(wasm),
    birth = address(birthWasm)
  const root = { address: address(rootWasm), code: blake2AsHex(rootWasm), origin: program, project }
  if (charter)
    root.charter = {
      founder: charter[0],
      committee: charter[1],
      bond: [address(bondCode), charter[3]],
    }
  const reg = { api, ws, program, owner, deployment, root }
  const scope = encode('(u32,u32)', genesisScope)
  const read = async (payload, type) => query(reg, payload, await head(), type)
  const deployments = [
    [root.address, rootWasm, rh.New + rootArgs],
    [
      program,
      wasm,
      h.New +
        project.slice(2) +
        birth.slice(2) +
        network.slice(2) +
        [...codes, ...roles, root.address, rh.AttestLedger].map((k) => k.slice(2)).join(''),
    ],
    [
      birth,
      birthWasm,
      bh.New +
        program.slice(2) +
        h.Enroll.slice(2) +
        root.address.slice(2) +
        rh.AttestBirth.slice(2),
    ],
  ]
  let message
  if (social) {
    const code = readFileSync('contracts/message/target/wasm32v1-none/release/world_message.wasm')
    assert.equal(blake2AsHex(code), messageCode)
    message = address(code)
    deployments.push([message, code, conversation.New + program.slice(2)])
  }
  if (charter) deployments.push([address(bondCode), bondCode, bondHeaders.New])
  // Reject oversized ledgers before registering a world that cannot start.
  if ((await api.query.gearProgram.programStorage(program)).isNone) {
    await ws.send('gear_calculateGasForUpload', [owner, u8aToHex(wasm), deployments[1][2], 0, true])
  }
  const costs = measure ? await (await import('./measure.mjs')).meter(ctx, profile) : null
  for (const [id, code, init] of deployments) {
    if (!(await api.query.gearProgram.programStorage(id)).isNone) continue
    const events = costs
      ? await costs.upload([id, code, init], alice, salt, root.address)
      : await submit(
          api.tx.gear.uploadProgram(u8aToHex(code), u8aToHex(salt), init, 50000000000, 0, true),
          alice,
        )
    assert(events.some((e) => e.method === 'MessageQueued' && e.data[2].toHex() === id))
  }
  const call = (id, payload, value = 0n, gas = 25000000000) =>
    api.tx.gear.sendMessage(id, payload, gas, value, true)
  const batch = (...calls) => submit(api.tx.utility.batchAll(calls), alice)
  const registration = () => read(h.Registration, '(H256,u32,u32,u32)')
  const skyAt = (at, plot, height = null) =>
    query(
      { ...reg, program: root.address },
      skyHeaders.SkyAt + encode('(u64,Option<u32>)', [plot, height]),
      at,
      'Option<(u32,u64,(i32,i32,u8),u64,u8,u32,u32,bool)>',
      0,
      2,
    )
  if (registryTest) {
    assert.equal(await skyAt(await head(), 0), null)
    const grant = encode('(u32,u32,u32)', [0, 1, 1])
    const fake = rh.AttestBirth + program.slice(2) + h.Enroll.slice(2) + bh.Grant.slice(2)
    await batch(
      call(program, h.RequestBinding),
      call(root.address, fake),
      call(program, h.Grant + grant),
      call(birth, bh.Grant + grant),
    )
    await batch(
      call(root.address, rh.Activate, 0n, 40000000000),
      call(
        program,
        h.Buy +
          encode('(u128,u64,Vec<u64>,(u64,u32),u32,u8)', [777, 1, [1], [1, 1], 0xffffffff, 0]) +
          scope,
        unit,
        48000000000,
      ),
    )
    assert.deepEqual(await registration(), [root.address, 0, 1, 0])
    assert.equal(await read(h.Receipt + owner.slice(2) + encode('u128', 777), receiptV9), null)
    await assert.rejects(verifyModules(reg, await head(), birth, codes, roles), /WORLD_MODULES/)
    console.log('PASS missing issuer, forged attestations and premature writes rejected')
  }
  if (councilCosts) {
    const shopSalt = blake2AsU8a(
      Buffer.concat([
        Buffer.from('MAW/Issuer/v1'),
        Buffer.from(program.slice(2) + encode('u32', 1), 'hex'),
      ]),
    )
    const init =
      craft.New +
      root.address.slice(2) +
      program.slice(2) +
      encode('u64', 1) +
      emptyAddress.slice(2)
    await costs.upload([address(workshopCode, shopSalt), workshopCode, init], alice, shopSalt)
  }
  const binding = api.tx.utility.batchAll([
    call(program, h.RequestBinding),
    call(birth, bh.RequestBinding),
  ])
  const activation = call(root.address, rh.Activate, 0n, 45000000000)
  if (costs) {
    await costs.execute(binding, alice, 'binding')
    await costs.execute(activation, alice, 'activation')
  } else {
    await submit(binding, alice)
    await submit(activation, alice)
  }
  console.log('DEV · Registry', await registration())
  const config = await read(h.Config, '(u32,u64,Vec<u64>,u128,u128,u32,u32,u8,H256)')
  console.log('DEV · Wilderness', program, config)
  assert.equal(config[8], project)
  const census = () => read(h.Census, '(H256,u64,u64,u16)')
  const [bound, , habitable, schema] = await census()
  assert.equal(bound, birth)
  assert.equal(schema, deployment === 23 ? 17 : 16)
  await verifyModules(reg, await head(), birth, codes, roles)
  const protocol = await readProtocol(reg, await head(), program, reg.deployment)
  const version = protocol.rules.version
  console.log('DEV · World', protocol.world, 'rules', version)
  assert.deepEqual(
    await query({ ...reg, program: birth }, bh.Binding, await head(), '(H256,H128,u32)'),
    [program, h.Enroll, 24],
  )
  console.log('DEV · Birth', birth)
  if (direct) {
    await verifyMessage(reg, await head(), message)
    console.log('DEV · Message', message)
    const pin = { environment: 'dev', rpc: 'ws://127.0.0.1:' + directPort, social: true, message }
    writeFileSync(
      'sdk/gameEndpoint.ts',
      "export const gameEndpoint: {environment:'dev'|'test';rpc:string;social:boolean;message?:string}=" +
        JSON.stringify(pin) +
        '\n',
    )
  }
  const [fee, origins] = await read(h.BirthRules, '(u128,Vec<u64>)')
  assert.equal(BigInt(fee), unit)
  assert.equal(BigInt(await read(h.HandoverFee, 'u128')), unit)
  assert.equal(origins.length, 12)
  if (council) {
    const { manifestPath } = await import('./council-node.mjs')
    const pin = {
      abi: 26, network, deployment, root, codes, birth, control, manifest,
      workshopCode: blake2AsHex(workshopCode),
      block: (await api.rpc.chain.getBlockHash(1)).toHex(),
    }
    writeFileSync(manifestPath, JSON.stringify(pin, null, 2) + '\n', { flag: 'wx' })
    return
  }
  if (solo) {
    const { checkSolo } = await import('./governance-check.mjs')
    await checkSolo({
      api,
      reg,
      root,
      call,
      batch,
      head,
      encode,
      owner,
      emptyAddress,
      manifest,
      target: dev,
      alternate: u8aToHex(solara.publicKey),
    })
    return
  }
  if (!smoke) {
    await verify(ctx, control)
    writeFileSync(
      'sdk/genesisDeployment.ts',
      `// Local Gear only. Generated by npm run vara:genesis.
export const wildernessProgram =
  '${program}'
export const projectAccount = '${project}'
export const projectOrigin = { block: ${control.block}, index: ${control.index} } as const
export const deploymentVersion: number = ${deployment}
export const registryPin: import('./worldRegistry.js').RegistryPin = ${JSON.stringify(root)}
export const moduleCodes: readonly string[] = ${JSON.stringify(codes)}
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
  const controller = (id) => read(h.Controller + encode('u64', id), 'Option<(H256,u64)>')
  const priorityMask = async (ids) => {
    const at = await head()
    const [rows, { height }] = await Promise.all([
      query(reg, h.Page + '0000000000000000', at, pageV9),
      lifecycle(reg, at),
    ])
    return ids.reduce(
      (bits, id, i) => bits | (rows.some((p) => p[0] === id && p[7] > height) ? 1 << i : 0),
      0,
    )
  }
  const expiry = async () => (await status())[0] + 120
  const send = async (pair, header, type, data, value, epoch = 1, rules = version) =>
    submit(
      api.tx.gear.sendMessage(
        program,
        header +
          encode(type, data) +
          ([h.Harvest, h.PrepareLand].includes(header)
            ? encode('u64', (await readTitle(reg, await head(), data[2])).revision)
            : '') +
          encode('(u64,u32)', [epoch, rules]) +
          ([h.Buy, h.Handover, h.Register].includes(header) ? encode('u32', await expiry()) : '') +
          (header === h.Buy ? encode('u8', await priorityMask(data[2])) : '') +
          scope,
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
  const site = deployment === 23 && !identityTest ? config[2][0] + 1 : flat[0][0]
  const region = config[2].findIndex((id) => Math.abs(id - site) <= 257)
  assert.ok(region >= 0)
  const c = config[2][region]
  const funds = async () =>
    (await (await api.at(await head())).query.system.account(project)).data.free.toBigInt()
  const projectStart = await funds()
  let travelLocked = 0n
  const identityLocked = async () =>
    BigInt((await read(h.Money, '(u128,u128,u128,u128,u128,u128,u128)'))[5]) -
    BigInt((await status())[4]) -
    travelLocked
  const birthType = '(u128,u64,Text,u32,u8,u32,u32)'
  const born = async (pair, nonce, tile, name, payment = fee, quoted = version) =>
    submit(
      api.tx.gear.sendMessage(
        birth,
        bh.Born + encode(birthType, [nonce, tile, name, 24, 0, quoted, await expiry()]) + scope,
        65000000000,
        payment,
        true,
      ),
      pair,
    )
  const travel =
    deployment === 23
      ? (await import('./travel-check.mjs')).travelCalls({ reg, head, encode, scope, expiry })
      : null
  const handover = (pair, nonce, action, to, ticket, id = 2, value = action === 7 ? unit : 0n) =>
    send(pair, h.Handover, '(u128,u8,u64,H256,u64)', [nonce, action, id, to, ticket], value)
  if (councilCosts) return
  if (costs) {
    await verifyMessage(reg, await head(), message)
    const { sample } = await import('./sample.mjs')
    return sample({
      commuteCosts,
      centers: config[2],
      ctx,
      reg,
      costs,
      travel,
      call,
      birth,
      birthType,
      encode,
      scope,
      expiry,
      version,
      message,
      c,
      plots,
      receipt,
      status,
      head,
    })
  }
  if (surveyTest) {
    const actors = [alice, aurora]
    await Promise.all(actors.map((p, i) => born(p, 1, site, 'Survey' + i)))
    const ids = Array.from({ length: 10 }, (_, i) => site + i + 1)
    const submissions = await Promise.all(
      actors.map(async (pair, i) => {
        const addr = u8aToHex(pair.publicKey)
        const resident = await read(h.TokenOf + addr.slice(2), 'u64')
        const targets = i ? ids.toReversed() : ids
        const order = await travel.build(2, resident, 0, [site], targets)
        return { addr, resident, targets, order }
      }),
    )
    await Promise.all(actors.map((p, i) => submit(travel.tx(submissions[i].order), p)))
    // Capture both payers after submission fees and before the draw. No
    // subsequent fixture transaction may change either balance in this window.
    const balancesAt = async (hash) => {
      const view = await api.at(hash)
      return Promise.all(
        submissions.map(async ({ addr }) =>
          (await view.query.system.account(addr)).data.free.toBigInt(),
        ),
      )
    }
    const accepted = await head()
    const before = await balancesAt(accepted)
    const closed = (hash) =>
      query(
        reg,
        atlas.ClosedRound + encode('u32', 1),
        hash,
        'Option<(u32,u32,u32,Vec<(u64,H256,u128)>,Option<(H256,u32)>)>',
        0,
        9,
      )
    assert.equal(await closed(accepted), null)
    for (let i = 0; i < 40 && (await status())[1] === 1; i++) await wait(1500)
    const at = await head()
    const origin = await query(reg, atlas.Origin, at, '(u16,u16,u32,H256,u32,u32)', 0, 9)
    assert.equal(origin[0], protocol.terrain)
    const results = await Promise.all(
      submissions.map(async ({ addr, resident, targets }) => {
        const receipt = await paymentOrder(reg, at, addr, '2')
        assert.deepEqual(receipt.terms.targets, targets)
        assert.equal(receipt.business.state, 2)
        assert.equal(receipt.business.paid + receipt.business.refund, unit / 10n)
        assert.equal(receipt.locked, receipt.business.paid)
        assert.equal(receipt.payments.length, receipt.business.refund ? 1 : 0)
        for (const leg of receipt.payments) {
          assert.equal(leg.purpose, 2)
          assert.equal(leg.recipient, addr)
          assert.equal(leg.value, receipt.business.refund)
          assert.equal(leg.state, 'credited')
          console.log('PASS original payer refund', addr, String(leg.value), leg.credit)
        }
        assert.deepEqual((await travel.position(resident, at)).slice(0, 2), [site, 0])
        return receipt.business
      }),
    )
    assert.deepEqual(results.flatMap((r) => r.ids).sort(), ids.slice().sort())
    assert.equal(results[0].paid + results[1].paid, unit / 10n)
    assert.equal(results[0].refund + results[1].refund, unit / 10n)
    // A delayed Gear dispatch may return unused gas in the same block.
    // Reconcile all inbound transfers separately from the specific message above.
    const incoming = submissions.map(() => 0n)
    const height = async (hash) => (await api.rpc.chain.getHeader(hash)).number.toNumber()
    const last = await height(at)
    for (let n = (await height(accepted)) + 1; n <= last; n++) {
      const view = await api.at(await api.rpc.chain.getBlockHash(n))
      for (const { event } of await view.query.system.events()) {
        if (!api.events.balances.Transfer.is(event)) continue
        const i = submissions.findIndex(({ addr }) => addr === event.data[1].toHex())
        if (i >= 0) incoming[i] += event.data[2].toBigInt()
      }
    }
    const after = await balancesAt(at)
    const journal = await closed(at)
    assert(journal?.[4] && journal[4][0] !== emptyAddress)
    assert(journal[1] >= journal[0] && journal[1] < journal[0] + 8)
    assert.equal(journal[3].length, 2)
    for (const [i, { addr, resident }] of submissions.entries()) {
      assert(
        journal[3].some(([id, payer, nonce]) => id === resident && payer === addr && nonce === 2),
      )
      assert.equal(after[i] - before[i], incoming[i], 'finalized payer balance mismatch')
      assert(incoming[i] >= results[i].refund)
    }
    console.log(
      'PASS balance reconciliation, other credits',
      incoming.map((v, i) => String(v - results[i].refund)),
      {
        origin: origin[2],
        originSource: origin[4],
        deadline: journal[0],
        draw: journal[1],
        source: journal[4][1],
      },
    )
    assert.equal((await status())[3], 118)
    assert.equal((await money(reg, at)).pending, 0n)
    console.log(
      'PASS same ten targets, opposite ordering, no travel, unique winners, exact split',
      schema,
      origin[0],
      codes[0],
    )
    return
  }
  if (registryTest) {
    await batch(
      call(
        program,
        ch.AuthorizePublisher +
          encode('(u32,u32,H256,(u32,u32))', [1, 0, u8aToHex(aurora.publicKey), genesisScope]),
      ),
    )
    assert.deepEqual(await namespace(reg, await head(), 1), {
      publisher: emptyAddress,
      grant: 0,
      count: 24,
    })
    console.log('PASS normal build rejects publisher grants')
    const start = await registration()
    assert(start[3] > 0)
    const at = await head()
    for (const wrong of [{ code: codes[0] }, { origin: birth }, { project: dev }]) {
      await assert.rejects(
        verifyModules({ ...reg, root: { ...root, ...wrong } }, at, birth, codes, roles),
        /WORLD_REGISTRATION/,
      )
    }
    const lookup = (payload, type, height = at) => query(reg, payload, height, type, 0, 9)
    const origin = await lookup(atlas.Origin, '(u16,u16,u32,H256,u32,u32)')
    assert.deepEqual(origin.slice(0, 2), [3, 1])
    assert.equal(origin[5], territory[2])
    assert.deepEqual(
      await query(reg, survey.SurveyLimits, at, '(u16,u8,u8,u8)', 0, 8),
      [2, 10, 32, 8],
    )
    const chunk = (x, z, height) =>
      lookup(atlas.Chunk + encode('(i32,i32)', [x, z]), 'Option<Vec<u64>>', height)
    assert.equal(await chunk(-8193, 0), null)
    const closed = (n, height) =>
      lookup(
        atlas.ClosedRound + encode('u32', n),
        'Option<(u32,u32,u32,Vec<(u64,H256,u128)>,Option<(H256,u32)>)>',
        height,
      )
    assert.equal(await closed(1), null)
    const grid = await locate(reg, at, worldId(-1, -1))
    assert.deepEqual(grid, { x: -1, z: -1, cx: -1, cz: -1, dx: 63, dz: 63, region: 523776 })
    assert.equal((await locate(reg, at, worldId(524287, 524287))).region, 1048576)
    assert.equal(await surfaceAt(reg, at, c + 2), null)
    const originalSurface = await surfaceAt(reg, at, c)
    const eastSurface = await surfaceAt(reg, at, c + 1)
    assert.deepEqual(
      [originalSurface.cornersDm[1], originalSurface.cornersDm[3]],
      [eastSurface.cornersDm[0], eastSurface.cornersDm[2]],
    )
    assert.equal(originalSurface.water, 0)
    assert.equal(originalSurface.mixed, false)
    assert(originalSurface.reliefDm <= 12)
    assert.equal(originalSurface.terrain, initial.find((row) => row[0] === c)[4])
    console.log('PASS grid, hidden cell, shared edge and dry birthplace', c, originalSurface)
    const h0 = start[3]
    const climate = await climateManifest(reg, at)
    assert.equal(climate.since, h0)
    const local = await environmentAt(reg, at, c)
    assert(local)
    assert.equal(await environmentAt(reg, at, c + 2), null)
    const publicAir = await regionalWeather(reg, at, c + 2, h0)
    assert.equal(publicAir.slot, 0)
    assert.equal(await regionalWeather(reg, at, c, h0 - 1), null)
    assert.equal(await regionalWeather(reg, at, c, 0xffffffff), null)
    assert.equal(local.slot, Math.floor(((local.height - h0) * 12) / 560))
    console.log('PASS v22 weather and hidden surface', climate, local)
    const anchor = await skyAt(at, 0, h0)
    assert.deepEqual(anchor.slice(0, 2), [h0, 0])
    assert.deepEqual(await skyAt(at, worldId(0, 0), h0), [
      h0,
      0,
      [40000000, 90000000, 5],
      0,
      0,
      21600000,
      43200000,
      true,
    ])
    const { blocksPerDay } = clockPolicy(reg.deployment)
    const expectedTime = (height) =>
      Number((BigInt(height - h0) * 86400000n) / BigInt(blocksPerDay))
    const firstBlock = await skyAt(at, 0, h0 + 1)
    assert.equal(firstBlock[1] - anchor[1], 154285)
    assert.equal(await skyAt(at, 0, h0 - 1), null)
    assert.equal(await skyAt(at, 0, 0xffffffff), null)
    assert.equal(await skyAt(at, 65536 + 2 ** 39 + 2 ** 19), null)
    const [north, equator, south, east] = await Promise.all(
      [
        [0, 0],
        [0, 81920],
        [0, 100000],
        [1, 81920],
      ].map(([x, z]) => skyAt(at, worldId(x, z))),
    )
    assert.deepEqual(north[2], [40000000, 90000000, 5])
    assert.deepEqual(equator[2], [0, 90000000, 4])
    assert.equal(south[2][2], 6)
    assert(Math.abs(north[4] - south[4]) === 2)
    assert.equal(equator[4], north[4])
    assert.equal(equator[6], 43200000)
    assert.equal(equator[7], equator[5] >= 21600000 && equator[5] < 64800000)
    assert.equal(equator[1], expectedTime(equator[0]))
    assert.equal(equator[5], (equator[1] + 21600000) % 86400000)
    assert.equal((east[5] - equator[5] + 86400000) % 86400000, 34)
    assert.equal(north[3], south[3])
    const invalid =
      bh.Born +
      encode(birthType, [3, site, 'Stale', 1, 0, version, await expiry()]) +
      encode('(u32,u32)', [0, 2])
    await batch(
      call(root.address, rh.Activate, 0n, 45000000000),
      call(birth, invalid, unit, 65000000000),
    )
    assert.deepEqual(await registration(), start)
    const later = await head()
    assert.deepEqual(await skyAt(later, 0, h0), anchor)
    const current = await skyAt(later, 0)
    assert(current[0] > north[0])
    assert.equal(current[1], expectedTime(current[0]))
    console.log(
      'PASS accelerated block clock, replay after reactivation, solar time and opposing seasons',
      anchor,
      current,
    )
    assert.equal((await census())[1], 0)
    await born(alice, 4, site, 'Registered')
    assert.equal((await census())[1], 1)
    const accepted = await head()
    assert.deepEqual(await surfaceAt(reg, accepted, c), originalSurface)
    const token = encode('((H256,H256),u32,u64,u64)', [[network, program], 1, 0, 1])
    const details = await query(
      reg,
      identity.BirthOf + token,
      accepted,
      'Option<(H256,H256,H256,(u64,u64,u32,u64,H256,Text,u32,u8),u32,H256)>',
      0,
      3,
    )
    const [, plot, birthHeight, birthMs] = details[3]
    assert.equal(plot, site)
    assert(birthHeight >= h0)
    assert.equal((await skyAt(accepted, site, birthHeight))[1], expectedTime(birthHeight))
    // Match finalized snapshots by Gear height, without assuming a native block offset.
    let cursor = accepted
    while (true) {
      const view = await api.at(cursor)
      const height = (await view.query.gear.blockNumber()).toNumber()
      assert(height >= birthHeight)
      if (height === birthHeight && (await view.query.timestamp.now()).toNumber() === birthMs) break
      assert.notEqual(cursor, later, 'Missing acceptance block for birth record')
      cursor = (await api.rpc.chain.getHeader(cursor)).parentHash.toHex()
    }
    console.log('PASS birth height and chain date', birthHeight, birthMs)
    const buy = (nonce, partition, generation) =>
      call(
        program,
        h.Buy +
          encode('(u128,u64,Vec<u64>,(u64,u32),u32,u8,(u32,u32))', [
            nonce,
            1,
            [site],
            [1, 1],
            0xffffffff,
            0,
            [partition, generation],
          ]),
        unit,
        48000000000,
      )
    await batch(buy(5, 1, 1), buy(6, 0, 2), buy(7, 0, 1))
    assert.equal(await receipt(alice, 5), null)
    assert.equal(await receipt(alice, 6), null)
    assert.equal((await receipt(alice, 7))[1], 2)
    assert.equal((await status())[5], 1)
    assert.equal((await funds()) - projectStart, unit)
    assert.equal((await paymentOrder(reg, await head(), owner, '7')).payments[0].state, 'credited')
    console.log('PASS registry pins, idempotent activation, stale scopes, birth and single sale')
    const { verifyFrontier, verifyFullRound } = await import('./travel-check.mjs')
    const batchIds = await verifyFrontier({
      ctx,
      reg,
      c,
      head,
      receipt,
      status,
      born,
      encode,
      scope,
      send,
      expiry,
    })
    const settled = await head()
    assert.deepEqual(await surfaceAt(reg, settled, c), originalSurface)
    assert.deepEqual(await environmentAt(reg, at, c), local)
    assert.equal(await environmentAt(reg, at, c + 2), null)
    assert(await environmentAt(reg, settled, c + 2))
    assert.deepEqual(await regionalWeather(reg, settled, c + 2, h0), publicAir)
    const revealed = await surfaceAt(reg, settled, c + 2)
    assert.deepEqual(
      [revealed.cornersDm[0], revealed.cornersDm[2]],
      [eastSurface.cornersDm[1], eastSurface.cornersDm[3]],
    )
    assert.equal(await surfaceAt(reg, settled, c + 3), null)
    const rows = await plots()
    assert.equal(rows.length, 112)
    for (const id of batchIds) {
      const cell = await surfaceAt(reg, settled, id)
      const row = rows.find((p) => p[0] === id)
      assert.equal(cell.terrain, row[4])
      assert.deepEqual(row.slice(5, 7), row[10])
      if (cell.water) assert(!row[3] && row[5] === 0)
    }
    const resources = await query(reg, h.Supply, settled, 'Vec<(u8,u64,u64,u64,u64,u64,u64,u64)>')
    for (const [kind, total, pool, ground, hand, escrow, installed, spent] of resources) {
      assert.equal(
        ground,
        rows.reduce((sum, p) => sum + p[5 + kind], 0),
      )
      assert.equal(total, pool + ground + hand + escrow + installed + spent)
    }
    console.log('PASS four fresh terrain reveals, unchanged origins and both budgets', resources)
    await verifyFullRound({ ctx, reg, head, status, born, encode, scope, expiry }, config[2])
    const checkpoint = await head()
    for (let round = 1; round <= 3; round++) {
      const [cutoff, done, rules, roster, draw] = await closed(round, checkpoint)
      assert(done >= cutoff && done < cutoff + 8)
      assert.equal(rules, 1)
      assert.equal(roster.length, 8)
      assert.deepEqual(
        draw,
        await query(reg, h.Evidence + encode('u32', round), checkpoint, 'Option<(H256,u32)>'),
      )
      const orders = await Promise.all(
        roster.map(([, addr, n]) => paymentOrder(reg, checkpoint, addr, String(n))),
      )
      assert.equal(orders.flatMap((o) => o.business.ids).length, [0, 4, 8, 32][round])
    }
    let count = 0
    for (let x = -2; x <= 1; x++)
      for (let z = -2; z <= 1; z++) {
        const rows = await chunk(x, z, checkpoint)
        for (const r of rows) count += BigInt(r).toString(2).split('1').length - 1
      }
    assert.equal(count, 152)
    console.log('PASS closed round replays, 16 chunk masks, revealed count', count)

    return
  }
  if (workshop || integrated) {
    const target = u8aToHex(aurora.publicKey)
    const world = root.address
    const terms = [[10, 1, 1], [2, 0], 2]
    const group = (pair, ...calls) => submit(api.tx.utility.batchAll(calls), pair)
    const get = async (address, payload, type, route, at) =>
      query({ ...reg, program: address }, payload, at ?? (await head()), type, 0, route)
    const key = encode('u64', 1)
    const proposal = () =>
      get(
        world,
        admission.Proposal + key,
        'Option<(H256,H256,H256,(u32,u32,u32),[u64;2],u64,bool,bool)>',
        4,
      )
    const issuer = () =>
      get(
        program,
        trade.Issuer + key,
        'Option<((H256,(u32,u32,u32),[u64;2],u64),u64,u64,u32,u32)>',
        5,
      )
    const order = (n) =>
      get(program, trade.TradeOrder + encode('u64', n), 'Option<(u64,u64,u64,u32,u32,u8,u32)>', 5)
    const audit = async () => {
      const [wood] = await balances(reg, await head())
      return [wood.inventory, wood.escrow, wood.spent]
    }
    const code = workshopCode
    const shopSalt = integrated
      ? blake2AsU8a(
          Buffer.concat([
            Buffer.from('MAW/Issuer/v1'),
            Buffer.from(program.slice(2) + encode('u32', 1), 'hex'),
          ]),
        )
      : salt
    const shop = address(code, shopSalt)
    if (integrated) {
      await born(alice, 1, site, 'Maker')
      assert.deepEqual(await controller(1), [owner, 1])
      if (!governed) assert.equal((await proposal())[2], shop)
      assert.equal(await issuer(), null)
    }
    const item = () => get(shop, craft.Item + key, 'Option<(H256,u64,u64)>', 1)
    const make = (serial, epoch = 1) =>
      call(shop, craft.Make + encode('(u64,u64)', [serial, epoch]), 0n, 55000000000)
    const reserve = async (last) =>
      call(
        program,
        trade.Reserve +
          encode('(u64,u64,(u64,u32),u64,u32,(u32,u32))', [
            1,
            1,
            [1, version],
            last,
            await expiry(),
            genesisScope,
          ]),
      )
    const nominate = () =>
      call(
        world,
        admission.Nominate +
          encode('(u64,H256,H256,(u32,u32,u32),[u64;2],u64)', [
            1,
            blake2AsHex(code),
            u8aToHex(shopSalt),
            ...terms,
          ]),
      )
    await group(
      alice,
      api.tx.gear.uploadProgram(
        u8aToHex(code),
        u8aToHex(shopSalt),
        craft.New + world.slice(2) + program.slice(2) + key + emptyAddress.slice(2),
        50000000000,
        0,
        true,
      ),
      nominate(),
      ...(integrated
        ? []
        : [
            call(
              birth,
              bh.Born +
                encode(birthType, [1, site, 'Maker', 1, 0, version, await expiry()]) +
                scope,
              unit,
              65000000000,
            ),
          ]),
    )
    if (!integrated || governed) assert.equal(await proposal(), null)
    const governance = governed
      ? (await import('./governance-check.mjs')).scenario({
          api,
          head,
          alice,
          aurora,
          operator,
          solara,
          world,
          shop,
          program,
          key,
          code,
          manifest,
          encode,
          call,
          group,
          get,
          issuer,
          proposal,
          emptyAddress,
          address,
          bond: address(bondCode),
        })
      : null
    if (governed) await governance.admit()
    assert.deepEqual(await controller(1), [owner, 1])
    await group(
      operator,
      call(
        program,
        ch.AuthorizePublisher + encode('(u32,u32,H256,(u32,u32))', [10, 0, target, genesisScope]),
      ),
      nominate(),
    )
    if (!governed) assert.deepEqual((await proposal()).slice(2), [shop, ...terms, false, false])
    await group(
      aurora,
      call(
        program,
        ch.Publish +
          encode('(u32,u32,u32,Option<u32>,H256,(u32,u32))', [
            10,
            1,
            1,
            null,
            blake2AsHex('workshop tool'),
            genesisScope,
          ]),
      ),
      call(world, admission.AttestIssuer + key + program.slice(2)),
      call(
        program,
        trade.InstallIssuer +
          encode('(u64,(H256,(u32,u32,u32),[u64;2],u64),bool,u32)', [
            1,
            [target, ...terms],
            false,
            0xffffffff,
          ]),
      ),
    )
    assert.equal(await issuer(), null)
    if (governed) await governance.executeGrant()
    await batch(
      call(shop, craft.Bind, 0n, 45000000000),
      call(
        program,
        h.Buy +
          encode('(u128,u64,Vec<u64>,(u64,u32),u32,u8)', [
            2,
            1,
            [site],
            [1, version],
            await expiry(),
            0,
          ]) +
          scope,
        unit,
        48000000000,
      ),
      call(
        program,
        h.Harvest +
          encode('(u128,u64,u64,u8,u32,u32,u64,(u64,u32))', [
            3,
            1,
            site,
            0,
            flat.find((p) => p[0] === site)[5],
            4,
            1,
            [1, version],
          ]) +
          scope,
        0n,
        48000000000,
      ),
    )
    assert.deepEqual((await issuer())?.[0], [shop, ...terms])
    if (integrated) {
      const pinned = await editionOf(reg, await head(), 10, 1, 1)
      assert.equal(pinned.publisher, world)
      assert.equal(pinned.digest, manifest)
      const looks = readFileSync('contracts/legacy/genesis/src/catalog.rs', 'utf8').matchAll(
        /b"(MAW\/person\/v1\/[^"]+)"/g,
      )
      const hashes = Array.from(
        looks,
        ([, look]) => '0x' + createHash('blake2s256').update(look).digest('hex'),
      )
      assert.equal(new Set(hashes).size, 24)
      const at = await head()
      for (const [i, digest] of hashes.entries())
        assert.deepEqual(await typeAt(reg, at, 1, i + 1), { revision: 0, digest })
      assert.deepEqual(await birthEdition(reg, at, 1), {
        model: 24,
        revision: 0,
        digest: hashes[23],
      })
    }
    assert.deepEqual(await audit(), [4, 0, 0])
    console.log('PASS code, salt, edition, authenticated issuer and inventory', shop)
    await batch(
      await reserve(0),
      await reserve(0),
      call(program, trade.Settle + key + owner.slice(2) + key),
    )
    assert.equal((await order(1))[5], 1)
    assert.equal(await order(2), null)
    assert.deepEqual(await audit(), [2, 2, 0])
    await group(aurora, make(1), call(program, trade.Release + key))
    assert.equal(await item(), null)
    assert.equal((await order(1))[5], 1)
    await batch(make(1), make(1))
    assert.equal((await order(1))[5], 2)
    assert.deepEqual(await item(), [program, 1, 1])
    assert.deepEqual(await audit(), [2, 0, 2])
    console.log(
      'PASS wallet consent, escrow, forged settlement rejected, duplicate craft charged once',
    )
    const produce = async (holder, epoch, expected) => {
      const source = () => get(shop, prod.Source + key, 'Option<(u64,u32,u32,u32)>', 2)
      const [token, start, prev] = await source()
      assert.equal(token, 1)
      const balance = async () => BigInt(await get(shop, prod.Balance + key, 'u128', 2))
      const before = await balance()
      for (let attempt = 0; attempt < 50; attempt++) {
        const elapsed = (await api.query.gear.blockNumber()).toNumber() - start
        const period = Math.floor(elapsed / 10)
        if (period > prev && elapsed % 10 <= 4) {
          const claim = () =>
            call(shop, prod.Collect + encode('(u64,u64,u32)', [1, epoch, period]), 0n, 55000000000)
          await group(holder, claim(), claim())
          assert.equal(await balance(), before + BigInt(expected))
          assert.deepEqual((await source()).slice(2), [
            expected ? period : prev,
            Number(before) + expected,
          ])
          return
        }
        await wait(1000)
      }
      throw Error('Production window not reached')
    }
    assert.deepEqual(await get(shop, prod.Policy, '(H256,H256,u64,u32,u32)', 2), [
      world,
      program,
      1,
      10,
      32,
    ])
    await produce(alice, 1, 1)
    const before = await head()
    const issued = await issuedAsset(reg, before, 1n)
    assert.equal(issued.controller, owner)
    assert.equal(issued.program, shop)
    assert.equal(issued.resident, 1n)
    if (governed) {
      await born(aurora, 1, site, 'Voter')
      assert.deepEqual(await controller(2), [target, 1])
      const { check } = await import('./succession-check.mjs')
      await check({ governance, order, reserve, audit, make })
      if (process.argv.includes('--withdraw')) {
        const { verifyWithdrawal } = await import('./bond-check.mjs')
        await verifyWithdrawal(ctx, address(bondCode))
      }
      return
    }
    await batch(await reserve(1), call(world, admission.RevokeIssuer + key))
    assert.equal((await issuer())[4], 0)
    assert.deepEqual(await audit(), [0, 2, 2])
    await handover(alice, 4, 7, target, 0, 1)
    assert.equal((await receipt(alice, 4))[1], 0)
    await submit(call(world, admission.RevokeIssuer + key), operator)
    if (integrated) {
      assert.equal((await issuer())[4], 0)
      const release = () => call(program, trade.Release + encode('u64', 2))
      await group(aurora, release())
      assert.equal((await order(2))[5], 1)
      await batch(release(), release(), call(world, admission.RelayIssuer + key))
    } else {
      assert.ok((await issuer())[4] > 0)
      await batch(make(2), call(world, admission.RelayIssuer + key))
      assert.equal((await order(2))[5], 1)
      await group(aurora, call(program, trade.Release + encode('u64', 2)))
    }
    assert.equal((await order(2))[5], 3)
    assert.deepEqual(await audit(), [2, 0, 2])
    assert.deepEqual((await issuer()).slice(1, 3), [0, 1])
    console.log('PASS handover blocked, release, replay, exact refund')
    await handover(alice, 5, 7, target, 0, 1)
    await handover(aurora, 6, 8, target, 1, 1)
    assert.deepEqual(await controller(1), [target, 2])
    await batch(make(1), await reserve(2))
    assert.equal(await order(3), null)
    await submit(make(1, 2), aurora)
    await produce(alice, 1, 0)
    await produce(aurora, 2, 1)
    console.log('PASS production follows resident, replay and former controller rejected')
    const final = await head()
    console.log('DEV · workshop checkpoints', before, final, issued.id)
    assert.deepEqual(await issuedAsset(reg, final, 1n), {
      ...issued,
      controller: target,
      version: 2n,
    })
    assert.equal(await issuedAsset(reg, final, 2n), null)
    assert.deepEqual(await item(), [program, 1, 1])
    assert.deepEqual(await audit(), [2, 0, 2])
    console.log(
      'PASS new controller, permanent resident ownership, inventory and issued item retained',
    )
    return
  }
  if (identityTest) {
    const target = u8aToHex(aurora.publicKey)
    const audience = u8aToHex(solara.publicKey)
    const challenge = blake2AsHex(randomBytes(32))
    const object = '((H256,H256),u32,u64,u64)'
    const ref = [[network, program], 1, 0, 1]
    const encoded = encode(object, ref)
    const readIdentity = async (header, args, type) =>
      query(reg, header + args, await head(), type, 0, 3)
    const accounts = (wallet) =>
      readIdentity(
        identity.ResidentOf,
        wallet.slice(2),
        '(Option<' + object + '>,Option<' + object + '>)',
      )
    const provenance = () =>
      readIdentity(
        identity.BirthOf,
        encoded,
        'Option<(H256,H256,H256,(u64,u64,u32,u64,H256,Text,u32,u8),u32,H256)>',
      )
    const state = (key = encoded) =>
      readIdentity(identity.ControlOf, key, 'Option<(H256,u64,u64,u8,[u64;2])>')
    const proof = () =>
      readIdentity(identity.ProofOf, encoded, 'Option<(u64,u64,Option<(H256,H256,u32,H256)>)>')
    const change = (version) =>
      readIdentity(
        identity.ChangeAt,
        encoded + encode('u64', version),
        'Option<(u64,u64,u128,u64,H256,H256,u32,H256)>',
      )
    const approve = async (epoch, seq, key = encoded) =>
      call(
        program,
        identity.ApproveProof +
          key +
          encode('((u64,u64),H256,H256,u32)', [[epoch, seq], audience, challenge, await expiry()]) +
          scope,
      )
    const consume = (grant, epoch, hash = challenge) =>
      call(
        program,
        identity.ConsumeProof + encoded + encode('(u64,H256,H256)', [epoch, grant, hash]) + scope,
      )
    const take = async (pair, nonce, action, to, ticket, epoch) =>
      send(
        pair,
        h.Handover,
        '(u128,u8,u64,H256,u64)',
        [nonce, action, 1, to, ticket],
        action === 7 ? unit : 0n,
        epoch,
      )
    await born(alice, 1, site, 'Identity')
    const original = await provenance()
    assert.deepEqual(original.slice(0, 3), [owner, program, birth])
    assert.deepEqual(original[3].slice(0, 2), [1, site])
    assert.equal(original[4], 0)
    assert.notEqual(original[5], emptyAddress)
    assert.equal(original[5], (await typeAt(reg, await head(), 1, 24)).digest)
    assert.deepEqual(await accounts(owner), [ref, ref])
    assert.equal(await change(1), null)
    const foreign = encode(object, [[network, birth], 1, 0, 1])
    assert.equal(await state(foreign), null)
    await batch(await approve(1, 0, foreign))
    assert.deepEqual(await proof(), [1, 0, null])
    await send(alice, h.Buy, '(u128,u64,Vec<u64>)', [2, 1, [site]], unit)
    await send(alice, h.Harvest, '(u128,u64,u64,u8,u32,u32)', [3, 1, site, 0, flat[0][5], 1], 0n)
    assert.deepEqual(await state(), [owner, 1, 0, 0, [1, 0]])
    await batch(await approve(1, 0))
    const grant = (await proof())[2][3]
    await submit(consume(grant, 1), aurora)
    assert.equal((await proof())[2][3], grant)
    await submit(consume(grant, 1), solara)
    assert.deepEqual(await proof(), [1, 1, null])
    await batch(await approve(1, 1))
    const outstanding = (await proof())[2][3]
    await submit(consume(grant, 1), solara)
    assert.equal((await proof())[2][3], outstanding)
    console.log('PASS world isolation, recipient-only proof and replay rejection')
    await take(alice, 4, 7, target, 0, 1)
    assert.equal((await state())[3], 8)
    await take(aurora, 5, 8, target, 1, 1)
    assert.deepEqual(await state(), [target, 2, 0, 0, [1, 0]])
    assert.deepEqual(await accounts(owner), [null, ref])
    assert.deepEqual(await accounts(target), [ref, null])
    assert.deepEqual(await proof(), [2, 2, null])
    assert.deepEqual((await change(2)).slice(0, 6), [1, 1, 4, 0, owner, target])
    assert.deepEqual((await plots()).find((row) => row[0] === site)[2], [target, 1])
    await born(alice, 6, site, 'Again')
    assert.equal((await receipt(alice, 6))[1], 0)
    assert.equal((await census())[1], 1)
    assert.equal((await paymentOrder(reg, await head(), owner, '6')).payments[0].state, 'credited')
    await take(aurora, 7, 7, owner, 0, 2)
    await take(alice, 8, 8, owner, 2, 2)
    assert.deepEqual((await change(3)).slice(0, 6), [2, 2, 7, 0, target, owner])
    assert.deepEqual(await provenance(), original)
    assert.deepEqual(await accounts(target), [null, null])
    assert.deepEqual(await accounts(owner), [ref, ref])
    assert.deepEqual((await plots()).find((row) => row[0] === site)[2], [owner, 1])
    await batch(await approve(1, 2), await approve(3, 2))
    const final = (await proof())[2][3]
    await submit(consume(outstanding, 3), solara)
    assert.equal((await proof())[2][3], final)
    await batch(
      call(program, identity.RevokeProof + encoded + encode('(u64,H256)', [3, final]) + scope),
    )
    assert.deepEqual(await proof(), [3, 3, null])
    const harvest = (nonce, epoch) =>
      send(
        alice,
        h.Harvest,
        '(u128,u64,u64,u8,u32,u32)',
        [nonce, 1, site, 0, flat[0][5] - 1, 1],
        0n,
        epoch,
      )
    await harvest(9, 1)
    assert.equal((await receipt(alice, 9))[1], 0)
    assert.deepEqual(await state(), [owner, 3, 0, 0, [1, 0]])
    await harvest(10, 3)
    assert.deepEqual(await state(), [owner, 3, 0, 0, [2, 0]])
    assert.equal((await funds()) - projectStart, 2n * unit)
    console.log(
      'PASS A-B-A, historical receipts, original birth slot, control epochs, title, stock and refunds',
    )
    return
  }
  if (catalogTest) {
    const publisher = u8aToHex(aurora.publicKey)
    const hash = (n) => blake2AsHex('catalog edition ' + n)
    const grant = (category, old, id = publisher) =>
      call(
        program,
        ch.AuthorizePublisher +
          encode('(u32,u32,H256,(u32,u32))', [category, old, id, genesisScope]),
      )
    const publish = (category, id, prev, digest, epoch = 1, key = genesisScope) =>
      call(
        program,
        ch.Publish +
          encode('(u32,u32,u32,Option<u32>,H256,(u32,u32))', [
            category,
            epoch,
            id,
            prev,
            digest,
            key,
          ]),
      )
    const write = (pair, ...calls) => submit(api.tx.utility.batchAll(calls), pair)
    const person = async (id) => typeAt(reg, await head(), 1, id)
    const certificate = async (id) => birthEdition(reg, await head(), id)
    const selected = async (pair, nonce, digest) =>
      submit(
        call(
          birth,
          sh.BornEdition +
            encode('(u128,u64,Text,u32,u8,u32,u32,(u32,u32),u32,H256)', [
              nonce,
              site,
              '星辰',
              25,
              0,
              version,
              await expiry(),
              genesisScope,
              1,
              digest,
            ]),
          unit,
          65000000000,
        ),
        pair,
      )
    await batch(
      call(
        birth,
        bh.Born + encode(birthType, [1, site, 'First', 19, 0, version, await expiry()]) + scope,
        unit,
        65000000000,
      ),
    )
    const first = { model: 19, revision: 0, digest: (await person(19)).digest }
    assert.notEqual(first.digest, emptyAddress)
    assert.deepEqual(await certificate(1), first)
    await write(solara, grant(1, 0))
    assert.equal((await namespace(reg, await head(), 1)).grant, 0)
    await write(operator, grant(1, 0), grant(10, 0), grant(2, 0))
    assert.deepEqual(await namespace(reg, await head(), 1), { publisher, grant: 1, count: 24 })
    assert.equal(await namespace(reg, await head(), 2), null)
    await batch(publish(1, 25, null, hash(7)))
    assert.equal(await person(25), null)
    await write(
      aurora,
      publish(1, 26, null, hash(7)),
      publish(1, 25, null, hash(7), 1, [0, 2]),
      publish(1, 25, null, hash(1)),
      publish(1, 19, 0, hash(2)),
      publish(10, 1, null, hash(3)),
    )
    assert.deepEqual(await person(25), { revision: 1, digest: hash(1) })
    assert.deepEqual(await person(19), { revision: 1, digest: hash(2) })
    const publication = await editionOf(reg, await head(), 10, 1, 1)
    assert.equal(publication.digest, hash(3))
    assert.equal(publication.publisher, publisher)
    assert.equal(publication.grant, 1)
    assert(publication.block > 0)
    assert.deepEqual(await certificate(1), first)
    console.log('PASS publisher isolation, namespace, legacy #19 and append #25')
    await selected(solara, 2, hash(1))
    const second = { model: 25, revision: 1, digest: hash(1) }
    assert.deepEqual(await certificate(2), second)
    await write(aurora, publish(1, 25, 1, hash(4)), publish(1, 25, 1, hash(5)))
    assert.deepEqual(await person(25), { revision: 2, digest: hash(4) })
    assert.deepEqual(await certificate(2), second)
    await write(operator, grant(1, 1, emptyAddress))
    await write(aurora, publish(1, 26, null, hash(6)))
    assert.equal(await person(26), null)
    await selected(aurora, 3, hash(1))
    const rejected = await paymentOrder(reg, await head(), publisher, '3')
    assert.equal(rejected.business.refund, unit)
    assert.equal(rejected.payments[0].recipient, publisher)
    assert.equal(rejected.payments[0].state, 'credited')
    assert.equal((await census())[1], 2)
    assert.equal((await funds()) - projectStart, unit)
    console.log('PASS edition pinned, stale quote refunded, publisher revoked and split reconciled')
    return
  }
  if (rulesTest) {
    const target = u8aToHex(aurora.publicKey)
    const traveler = u8aToHex(solara.publicKey)
    const versionAt = (id) =>
      read(
        h.RuleVersion + encode('u32', id),
        'Option<(u32,H256,H256,(u128,u128,u128,u128),(u32,u32,u32))>',
      )
    const terms = (wallet, nonce) =>
      read(
        h.OrderTerms + encode('(H256,u128)', [wallet, nonce]),
        'Option<(u32,u32,u64,u128,Vec<u64>,u32,u32,H256,u8)>',
      )
    const change = (pair, start) =>
      submit(
        api.tx.gear.sendMessage(
          program,
          h.ScheduleRules +
            encode('(H256,u32,u32,(u128,u128,u128,u128),(u32,u32,u32))', [
              blake2AsHex('test proposal'),
              1,
              start,
              [unit / 50n, unit * 2n, (3n * unit) / 2n, 2n * unit],
              [100, 10, 800],
            ]),
          48000000000,
          0,
          true,
        ),
        pair,
      )
    await born(alice, 1, site, 'Before')
    assert.equal((await receipt(alice, 1))[1], 2)
    await handover(alice, 2, 7, target, 0, 1)
    const original = await terms(owner, 2)
    assert.equal(original[6] - original[5], 600)
    assert.equal(BigInt(original[3]), unit)
    assert.equal(original[7], project)
    await change(solara, (await status())[0] + 24)
    assert.equal(await versionAt(2), null)
    const start = (await status())[0] + 20
    await change(operator, start)
    assert.equal((await versionAt(2))[0], start)
    assert.equal((await readProtocol(reg, await head(), program, reg.deployment)).rules.version, 1)
    console.log('PASS emergency denied, scheduled revision 2 at', start)
    for (let i = 0; i < 60 && (await status())[0] < start; i++) await wait(2000)
    const next = (await readProtocol(reg, await head(), program, reg.deployment)).rules
    assert.equal(next.version, 2)
    assert.equal(next.ttl, 800)
    assert.equal(next.birth, (3n * unit) / 2n)
    assert.equal(next.window, 10)
    const offered = await read(h.OfferTerms + encode('u64', 1), 'Option<(u64,u32,u128)>')
    assert.deepEqual(offered.slice(0, 2), [1, 1])
    assert.equal(BigInt(offered[2]), unit)
    assert.deepEqual(await read(h.RoundTerms, '(u32,u32,Option<u32>)'), [2, 10, null])
    await handover(aurora, 3, 8, target, 1, 1)
    assert.deepEqual(await controller(1), [target, 2])
    assert.deepEqual(await terms(owner, 2), original)
    const held = await paymentOrder(reg, await head(), owner, '2')
    assert.equal(held.business.ruleVersion, 1)
    assert.equal(held.business.paid, unit)
    assert.equal(held.payments[0].state, 'credited')
    assert.equal((await funds()) - projectStart, unit)
    console.log('PASS old transfer settled at v1, original fee and timing preserved')
    await born(solara, 4, site, 'Late')
    const late = await paymentOrder(reg, await head(), traveler, '4')
    assert.equal(late.business.state, 0)
    assert.equal(late.business.refund, unit)
    assert.equal(late.payments[0].recipient, traveler)
    assert.equal(late.payments[0].state, 'credited')
    assert.equal((await terms(traveler, 4))[0], 1)
    assert.equal((await census())[1], 1)
    await born(solara, 5, site, 'After', next.birth, 2)
    assert.equal(BigInt((await receipt(solara, 5))[4]), next.birth)
    assert.equal((await census())[1], 2)
    console.log('PASS stale birth refunded to signer, new quote minted once')
    const sale = (nonce, until, mask) =>
      api.tx.gear.sendMessage(
        program,
        h.Buy +
          encode('(u128,u64,Vec<u64>,(u64,u32),u32,u8)', [nonce, 1, [site], [2, 2], until, mask]) +
          scope,
        48000000000,
        next.buy,
        true,
      )
    const until = await expiry()
    await submit(
      api.tx.utility.batchAll([sale(8, start, 0), sale(9, until, 1), sale(6, until, 0)]),
      aurora,
    )
    for (const nonce of [8, 9]) {
      const denied = await paymentOrder(reg, await head(), target, String(nonce))
      assert.equal(denied.business.state, 0)
      assert.equal(denied.business.refund, next.buy)
      assert.equal(denied.payments[0].state, 'credited')
    }
    assert.equal(BigInt((await receipt(aurora, 6))[4]), next.buy)
    assert.equal((await funds()) - projectStart, unit + (next.birth + next.buy) / 2n)
    await send(
      aurora,
      h.Register,
      '(u128,u64,u32,Vec<u64>)',
      [7, 1, 1, [c + 2]],
      next.explore,
      2,
      2,
    )
    const roundTerms = await terms(target, 7)
    assert.equal(roundTerms[6] - roundTerms[5], next.window)
    assert.deepEqual(roundTerms[4], [c + 2])
    for (let i = 0; i < 40 && (await status())[1] === 1; i++) await wait(2000)
    const registration = await paymentOrder(reg, await head(), target, '7')
    assert.equal(registration.business.paid, next.explore)
    assert.equal(registration.business.ruleVersion, 2)
    const totals = await money(reg, await head())
    assert.equal(totals.refundSent, unit + 2n * next.buy)
    assert.equal(totals.pending + totals.due, 0n)
    assert.equal(totals.locked, totals.projectSent + next.explore)
    console.log('PASS v2 first sale, exploration and payment conservation', totals)
    return
  }
  if (assets) {
    const target = u8aToHex(aurora.publicKey)
    const deed = async () => readTitle(reg, await head(), site)
    const audit = async () => balances(reg, await head())
    const job = async (id) => estateOrder(reg, await head(), id)
    const tx = (header, type, args, value = 0n) =>
      api.tx.gear.sendMessage(
        program,
        header +
          encode(type, args) +
          ([h.Buy, h.Harvest, h.PrepareLand].includes(header) ? scope : ''),
        48000000000,
        value,
        true,
      )
    const group = (pair, ...calls) => submit(api.tx.utility.batchAll(calls), pair)
    const estate = (nonce, id, rev, op, arg) =>
      tx(h.RehearseEstate, '(u128,u64,u64,u64,u8,u64,(u64,u32))', [
        nonce,
        id,
        site,
        rev,
        op,
        arg,
        [1, version],
      ])
    const harvest = (nonce, kind, qty, revision) =>
      tx(h.Harvest, '(u128,u64,u64,u8,u32,u32,u64,(u64,u32))', [
        nonce,
        1,
        site,
        kind,
        flat[0][5 + kind],
        qty,
        revision,
        [1, version],
      ])
    await born(alice, 1, site, 'Builder')
    await born(aurora, 1, flat.at(-1)[0], 'Buyer')
    await group(
      alice,
      tx(
        h.Buy,
        '(u128,u64,Vec<u64>,(u64,u32),u32,u8)',
        [2, 1, [site], [1, version], await expiry(), 0],
        unit,
      ),
      harvest(3, 0, 4, 0),
      harvest(4, 0, 4, 1),
      harvest(5, 1, 1, 1),
    )
    assert.equal((await receipt(alice, 3))[1], 0)
    assert.deepEqual(
      (await audit()).map((r) => r.inventory),
      [4, 1],
    )
    const sale = await paymentOrder(reg, await head(), owner, '2')
    assert.deepEqual(sale.business.ids, [site])
    assert.equal(sale.payments[0].state, 'credited')
    assert.equal(sale.payments[0].recipient, project)
    assert.equal(sale.locked, unit / 2n)
    await group(
      alice,
      tx(h.PrepareLand, '(u128,u64,u64,u64,(u64,u32))', [6, 1, site, 1, [1, version]]),
      tx(h.RetryPayment, '(H256,u128,u8)', [owner, 2, 0]),
    )
    assert.equal((await deed()).revision, 2n)
    assert.equal((await funds()) - projectStart, (3n * unit) / 2n)
    assert.deepEqual(await money(reg, await head()), {
      received: 3n * unit,
      pending: 0n,
      due: 0n,
      projectSent: (3n * unit) / 2n,
      refundSent: 0n,
      locked: (3n * unit) / 2n,
      verifiedBurn: 0n,
    })
    console.log('PASS title quote, bank credit, duplicate payment blocked and funds balanced')
    const zone = (id, rev, country) =>
      tx(h.RehearseZone, '(u64,u64,u64,u64,u8)', [id, rev, country, 0, 0])
    await submit(zone(site, 2, 1), operator)
    await submit(estate(7, 1, 3, 16, 1), alice)
    assert.equal((await audit())[0].escrow, 2)
    assert.equal((await deed()).order, 1)
    await group(alice, estate(8, 1, 4, 17, 1), estate(9, 1, 5, 19, 2), estate(10, 1, 6, 21, 1))
    assert.equal((await receipt(alice, 10))[1], 0)
    assert.equal((await job(2)).buyer, 2)
    assert.equal((await audit())[0].installed, 2)
    await submit(estate(2, 2, 6, 20, 2), aurora)
    const delivered = await deed()
    assert.equal(delivered.owner, 2)
    assert.equal(delivered.jurisdiction, 1)
    assert.equal(delivered.fixture, 1)
    await submit(estate(11, 1, 7, 21, 1), alice)
    assert.equal((await receipt(alice, 11))[1], 0)
    await group(aurora, estate(3, 2, 7, 21, 1), estate(4, 2, 8, 21, 1))
    assert.equal((await receipt(aurora, 4))[1], 0)
    assert.equal((await deed()).fixture, 0)
    assert.deepEqual((await job(1)).recovered, [1, 0])
    assert.deepEqual(
      (await audit()).map((r) => [r.inventory, r.escrow, r.installed, r.spent]),
      [
        [1, 0, 0, 3],
        [0, 0, 0, 1],
      ],
    )
    for (const [addr, wood] of [
      [owner, 0],
      [target, 1],
    ])
      assert.deepEqual(await read(h.Inventory + addr.slice(2), '(u64,u64,u64)'), [2, wood, 0])
    // Checkpoints can only be requested after notice, when writes have stopped.
    await submit(
      tx(h.Announce, '(H256,H256,H256)', [
        blake2AsHex(randomBytes(32)),
        codes[0],
        blake2AsHex(randomBytes(32)),
      ]),
      operator,
    )
    for (let i = 0; i < 50 && (await lifecycle(reg, await head())).phase === 1; i++)
      await wait(2000)
    assert.equal((await lifecycle(reg, await head())).phase, 2)
    assert.ok(await read(h.Checkpoint, 'Option<H256>'))
    console.log(
      'PASS escrow, building and land delivery, salvage to new owner, conservation and checkpoint',
    )
    return
  }
  if (rehearsal) {
    const call = (pair, header, type, args) =>
      submit(
        api.tx.gear.sendMessage(
          program,
          header + encode(type, args) + (header === h.Protect ? scope : ''),
          48000000000,
          0,
          true,
        ),
        pair,
      )
    const guardian = ctx.keyring.addFromUri('//WorldDev//ProtectionTest')
    // Reserve both calls at the maximum gas price, plus network fees and the keep-alive deposit.
    const reserve =
      2n * 48000000000n * BigInt(api.consts.gearBank.gasMultiplier.toJSON().valuePerGas) +
      api.consts.balances.existentialDeposit.toBigInt() +
      2n * unit
    const free = (await api.query.system.account(guardian.address)).data.free.toBigInt()
    if (free < reserve)
      await submit(api.tx.balances.transferKeepAlive(guardian.address, reserve - free), alice)
    const guard = u8aToHex(guardian.publicKey)
    const target = u8aToHex(aurora.publicKey)
    const life = async () => lifecycle(reg, await head())
    const safety = async () => protection(reg, await head(), 1)
    const protect = (pair, nonce, action, revision, to = emptyAddress, delay = 0, ticket = 0) =>
      call(pair, h.Protect, '(u128,u8,u64,(u64,u64),H256,u32,u64)', [
        nonce,
        action,
        1,
        [1, revision],
        to,
        delay,
        ticket,
      ])
    await born(alice, 1, site, 'Guard test')
    assert.deepEqual(await controller(1), [owner, 1])
    await protect(alice, 2, 11, 0, guard, 60)
    assert.equal((await safety()).revision, 1n)
    await protect(guardian, 3, 12, 1, guard, 60)
    assert.deepEqual((await safety()).guard, [guard, 60])
    await handover(alice, 4, 7, target, 0, 1)
    assert.equal((await receipt(alice, 4))[1], 1)
    await handover(aurora, 5, 8, target, 1, 1)
    assert.equal((await receipt(aurora, 5))[1], 0)
    assert.deepEqual(await controller(1), [owner, 1])
    await protect(guardian, 6, 14, 2, emptyAddress, 0, 1)
    assert.equal(BigInt((await receipt(alice, 4))[5]), unit)
    assert.equal((await safety()).ready, null)
    console.log('PASS guardian consent, delayed acceptance and veto refund')
    const pause = (who) => call(who, h.Pause, '(u8,u32,Text)', [2, 120, 'DEV sale inspection'])
    await pause(alice)
    assert.deepEqual((await life()).pauses, [])
    await pause(solara)
    assert.equal((await life()).pauses[0].module, 2)
    const buy = (nonce) => send(alice, h.Buy, '(u128,u64,Vec<u64>)', [nonce, 1, [site]], unit)
    await buy(7)
    assert.equal(BigInt((await receipt(alice, 7))[5]), unit)
    assert.equal((await status())[5], 0)
    await handover(alice, 8, 7, target, 0, 1)
    assert.equal((await receipt(alice, 8))[1], 1)
    console.log('PASS unauthorized pause rejected, selective stop and direct buy refund')
    const next = blake2AsHex(randomBytes(32)),
      proposal = blake2AsHex(randomBytes(32))
    await call(operator, h.Announce, '(H256,H256,H256)', [next, codes[0], proposal])
    assert.equal((await life()).phase, 1)
    for (let i = 0; i < 50 && (await life()).phase === 1; i++) await wait(2000)
    assert.equal((await life()).phase, 2)
    const checkpoint = () => read(h.Checkpoint, 'Option<H256>')
    assert.equal(await checkpoint(), null)
    await handover(alice, 9, 9, target, 2, 1)
    assert.equal(BigInt((await receipt(alice, 8))[5]), unit)
    const digest = await checkpoint()
    assert.ok(digest)
    // Invalid exit requests cannot keep changing the digest after draining.
    await handover(alice, 12, 9, target, 2, 1)
    assert.equal(await checkpoint(), digest)
    await call(operator, h.Archive, '(H256,H256)', [proposal, emptyAddress])
    assert.equal((await life()).phase, 2)
    await call(operator, h.Archive, '(H256,H256)', [proposal, digest])
    assert.equal((await life()).phase, 3)
    await verifyModules(reg, await head(), birth, codes, roles)
    const claim = {
      network,
      source: program,
      birth,
      codes,
      emergency: roles[0],
      governance: roles[1],
      successor: next,
      successorCode: codes[0],
      proposal,
      digest,
      height: (await life()).archive[0],
    }
    await verifyArchive(reg, claim)
    await assert.rejects(verifyArchive(reg, { ...claim, successor: target }), /INVALID_ARCHIVE/)
    await born(aurora, 10, site, 'Denied')
    await buy(11)
    assert.equal((await census())[1], 1)
    assert.equal((await status())[5], 0)
    assert.equal(await receipt(alice, 11), null)
    assert.equal(await checkpoint(), digest)
    assert.deepEqual(await controller(1), [owner, 1])
    console.log('PASS notice, draining, outstanding escrow, archive digest and read-only history')
    return
  }
  if (process.argv.includes('--fees')) {
    const target = u8aToHex(aurora.publicKey)
    await born(alice, 1, site, 'Fee test')
    assert.equal(BigInt((await receipt(alice, 1))[4]), unit)
    assert.equal(await identityLocked(), unit / 2n)
    assert.equal((await funds()) - projectStart, unit / 2n)
    console.log('PASS birth split')
    await handover(alice, 2, 7, target, 0, 1, unit / 2n)
    assert.equal(BigInt((await receipt(alice, 2))[5]), unit / 2n)
    await handover(alice, 3, 7, target, 0, 1)
    assert.equal((await receipt(alice, 3))[1], 1)
    assert.deepEqual(await controller(1), [owner, 1])
    assert.equal(await identityLocked(), unit / 2n)
    assert.equal((await funds()) - projectStart, unit / 2n)
    console.log('PASS escrow and wrong amount refund')
    await handover(aurora, 4, 10, target, 1, 1)
    assert.equal(BigInt((await receipt(alice, 3))[5]), unit)
    assert.equal((await funds()) - projectStart, unit / 2n)
    assert.deepEqual(await controller(1), [owner, 1])
    const returned = await paymentOrder(reg, await head(), owner, '3')
    assert.equal(returned.payments[0].state, 'credited')
    assert.equal(returned.payments[0].recipient, owner)
    assert.equal(returned.payments[0].value, unit)
    assert.equal(returned.payments[0].purpose, 2)
    assert.notEqual(returned.source, returned.closed[0])
    console.log('PASS decline refund')
    await handover(alice, 5, 7, target, 0, 1)
    await handover(aurora, 6, 8, target, 2, 1)
    assert.equal((await receipt(aurora, 6))[1], 2)
    assert.equal(BigInt((await receipt(aurora, 6))[4]), 0n)
    assert.equal(BigInt((await receipt(alice, 5))[4]), unit)
    assert.equal((await funds()) - projectStart, unit)
    assert.equal(await identityLocked(), unit)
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
        [10 + kind, 1, site, kind, flat.find((row) => row[0] === site)[5 + kind], 2 - kind],
        0,
        2,
      )
      assert.equal((await receipt(aurora, 10 + kind))[1], 2)
    }
    await send(aurora, h.PrepareLand, '(u128,u64,u64)', [12, 1, site], 0, 2)
    assert.equal((await plots()).find((p) => p[0] === site)[9], true)
    await submit(travel.tx(await travel.build(13, 1, 0, [site], [c + 2], 1, 2)), aurora)
    for (let i = 0; i < 40 && (await status())[1] === 1; i++) await wait(2000)
    const settled = await receipt(aurora, 13)
    assert.equal(settled[1], 2)
    assert.equal(settled[6], version)
    assert.deepEqual((await plots()).find((p) => p[0] === c + 2)[1], [target, 1])
    const discovery = await paymentOrder(reg, await head(), target, '13')
    assert.equal(discovery.locked, unit / 100n)
    assert.equal(discovery.payments.length, 0)
    assert.equal((await money(reg, await head())).pending, 0n)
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
  assert.equal(await identityLocked(), BigInt(fee))
  assert.equal((await read(h.BirthRules, '(u128,Vec<u64>)'))[1][region], 2)
  const before = await funds()
  // A corner of a 3x3 origin has two unknown edges sharing the same departure.
  const ids = [c + 1 + 512, c + 2 + 256]
  const requests = await Promise.all([
    travel.build(1, 1, 0, [site, site + 256], ids),
    travel.build(1, 2, 0, [site, site + 256], [ids[0]]),
  ])
  travelLocked = requests[0].fare + requests[1].fare
  await Promise.all([submit(travel.tx(requests[0]), alice), submit(travel.tx(requests[1]), aurora)])
  let s = await status()
  console.log('registered', s)
  for (let i = 0; i < 40 && s[1] === 1; i++) {
    await wait(2000)
    s = await status()
  }
  console.log('settled', s)
  assert.equal(s[3], 110)
  assert.equal(BigInt(s[4]), (2n * unit) / 100n)
  const a = await receipt(alice, 1),
    b = await receipt(aurora, 1)
  assert.equal(a[1], 2)
  assert.equal(b[1], 2)
  assert.equal(a[3].length + b[3].length, 2)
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
  assert.equal(BigInt(s[4]), (2n * unit) / 100n + (BigInt(s[5]) * unit) / 2n)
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
  const supply = await read(h.Supply, 'Vec<(u8,u64,u64,u64,u64,u64,u64,u64)>')
  for (const [, total, pool, ground, stock, escrow, installed, spent] of supply)
    assert.equal(total, pool + ground + stock + escrow + installed + spent)
  assert.deepEqual(
    supply.map((row) => row[7]),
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
  assert.deepEqual((await census()).slice(1), [3, count, schema])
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
  assert.equal(await identityLocked(), 2n * unit)
  assert.equal(await balance(bob), 0)
  assert.equal(await balance(dev), 1)
  assert.deepEqual((await travel.position(2)).slice(0, 2), [site + 256, 1])
  assert.equal((await travel.journey(2, 1))[0][0], bob)
  const retired = await travel.build(101, 2, 1, [site + 256, site])
  await submit(travel.tx(retired), aurora)
  assert.deepEqual((await travel.position(2)).slice(0, 2), [site + 256, 1])
  const resume = await travel.build(102, 2, 1, [site + 256, site], [], 1, 2)
  await submit(travel.tx(resume), operator)
  assert.deepEqual((await travel.position(2)).slice(0, 2), [site, 2])
  assert.equal((await travel.journey(2, 2))[0][0], dev)
  console.log(
    'PASS handover retains position, rejects previous signer, new controller continues history',
  )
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
