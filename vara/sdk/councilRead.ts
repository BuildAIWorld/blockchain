import { ApiPromise, WsProvider } from '@polkadot/api'
import { VARA_LOCAL } from './config.js'
import { amount, query, type Registry } from './registry.js'
import { emptyAddress, verifyModules } from './lifecycle.js'
import { readProtocol } from './protocol.js'
import { genesisHeaders as h, atlasHeaders } from './genesisHeaders.js'
import { money, paymentOrder } from './assets.js'
import { worldId, worldPoint } from './worldGrid.js'
import { account, finance, transfers, verifyPure } from './councilFinance.js'
import { encode, governanceReader } from './councilGovernance.js'
import type { Land, Order, Pin, Point, World } from './councilTypes.js'

export const endpoint = 'ws://127.0.0.1:19944'
export function validatePin(pin: Pin) {
  if (
    pin.network !== VARA_LOCAL ||
    pin.deployment !== 23 ||
    pin.abi !== 26 ||
    pin.root.charter.founder !== pin.control.creator ||
    pin.codes.length !== 2
  )
    throw Error('UNSUPPORTED_DEPLOYMENT')
  for (const id of [
    pin.block,
    pin.root.address,
    pin.root.origin,
    pin.root.project,
    pin.root.code,
    pin.birth,
    pin.manifest,
    pin.workshopCode,
    ...pin.codes,
    ...pin.root.charter.bond,
  ])
    if (!/^0x[a-f0-9]{64}$/.test(id) || id === emptyAddress) throw Error('PIN')
}

export async function connectCouncil(pin: Pin) {
  validatePin(pin)
  const ws = new WsProvider(endpoint, false, {}, 15000)
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(Error('CONNECT_TIMEOUT')), 8000)
    })
    await Promise.race([ws.connect(), timeout])
    const api = await Promise.race([
      ApiPromise.create({ provider: ws, noInitWarn: true, throwOnConnect: true }),
      timeout,
    ])
    if (
      api.genesisHash.toHex() !== VARA_LOCAL ||
      (await api.rpc.system.chainType()).toString() !== 'Development' ||
      (await api.rpc.chain.getBlockHash(1)).toHex() !== pin.block
    )
      throw Error('DEV_ONLY')
    const reg: Registry = {
      api,
      ws,
      deployment: pin.deployment,
      root: pin.root,
      program: pin.root.origin,
      owner: emptyAddress,
    }
    verifyPure(reg, pin)
    return reg
  } catch (e) {
    await ws.disconnect()
    throw e
  } finally {
    clearTimeout(timer)
  }
}

export function councilRead(reg: Registry, pin: Pin) {
  const { api } = reg
  const governance = governanceReader(reg, pin)
  async function snapshot(at?: string): Promise<World> {
    const final = await api.rpc.chain.getFinalizedHead()
    if (at !== undefined) {
      if (!/^0x[a-f0-9]{64}$/.test(at)) throw Error('BLOCK')
      const [pinned, head] = await Promise.all([
        api.rpc.chain.getHeader(at),
        api.rpc.chain.getHeader(final),
      ])
      if (
        pinned.number.toNumber() > head.number.toNumber() ||
        (await api.rpc.chain.getBlockHash(pinned.number.toNumber())).toHex() !== at
      )
        throw Error('BLOCK')
    }
    const hash = at ?? final.toHex()
    const view = await api.at(hash)
    const read = <T>(payload: string, type: string) => query(reg, payload, hash, type) as Promise<T>
    const [header, height, config, census, status, territory, birth, protocol] = await Promise.all([
      api.rpc.chain.getHeader(hash),
      view.query.gear!.blockNumber!(),
      read<[number, number, number[], unknown, unknown, number, number, number, string]>(
        h.Config,
        '(u32,u64,Vec<u64>,u128,u128,u32,u32,u8,H256)',
      ),
      read<[string, number, number, number]>(h.Census, '(H256,u64,u64,u16)'),
      read<[number, number, number, number]>(
        h.Status + emptyAddress.slice(2),
        '(u32,u32,u32,u64,u128,u64,Vec<u64>,Option<(u32,Vec<u64>,u128)>)',
      ),
      read<[number, number, number, number]>(h.Territory, '(u32,u64,u32,u64)'),
      read<[string, number[]]>(h.BirthRules, '(u128,Vec<u64>)'),
      readProtocol(reg, hash, reg.program, pin.deployment),
      verifyModules(reg, hash, pin.birth, pin.codes),
    ])
    const [, population, , schema] = census
    const [, round, deadline, count] = status
    const capacity = territory[1],
      cap = config[1]
    if (
      config[8] !== pin.root.project ||
      census[0] !== pin.birth ||
      schema !== 17 ||
      birth[1].length !== config[2].length ||
      birth[1].reduce((n, v) => n + v, 0) !== population ||
      cap !== protocol.cap ||
      count > capacity ||
      capacity > cap
    )
      throw Error('INCONSISTENT')
    const [ledger, nativeFunds, decisions] = await Promise.all([
      money(reg, hash).catch(() => null),
      finance(view, pin).catch(() => null),
      governance.snapshot(hash).catch(() => null),
    ])
    const { version, birth: fee, buy, explore, transfer } = protocol.rules
    return {
      hash,
      native: header.number.toNumber(),
      gear: Number(height),
      round,
      deadline,
      count,
      capacity,
      cap,
      initial: config[0] ** 2,
      population,
      origins: config[2].map((id, i) => ({ ...worldPoint(id), residents: birth[1][i]! })),
      rules: {
        version,
        birth: amount(fee),
        buy: amount(buy),
        explore: amount(explore),
        transfer: amount(transfer),
      },
      funds: ledger && {
        received: amount(ledger.received),
        pending: amount(ledger.pending),
        due: amount(ledger.due),
        projectSent: amount(ledger.projectSent),
        refundSent: amount(ledger.refundSent),
        locked: amount(ledger.locked),
        verifiedBurn: amount(ledger.verifiedBurn),
      },
      finance: nativeFunds,
      governance: decisions,
    }
  }
  async function land(at: string, center: Point, round: number): Promise<Land> {
    const { x, z } = center
    const plot = worldId(x, z)
    const cx = Math.floor(x / 64),
      cz = Math.floor(z / 64)
    if (!Number.isInteger(round) || round < 0 || round > 0xffffffff) throw Error('ROUND')
    const [rows, journal] = await Promise.all([
      query(
        reg,
        atlasHeaders.Chunk + encode(reg, '(i32,i32)', [cx, cz]),
        at,
        'Option<Vec<u64>>',
        0,
        9,
      ) as Promise<(string | number)[] | null>,
      round
        ? (query(
            reg,
            atlasHeaders.ClosedRound + encode(reg, 'u32', round),
            at,
            'Option<(u32,u32,u32,Vec<(u64,H256,u128)>,Option<(H256,u32)>)>',
            0,
            9,
          ) as Promise<
            [number, number, number, [number, string, string][], [string, number] | null] | null
          >)
        : null,
    ])
    if (rows?.length !== 64) throw Error('CHUNK')
    return landResult(center, plot, cx, cz, rows, journal)
  }
  async function order(at: string, payer: string, nonce: string): Promise<Order | null> {
    if (!/^\d{1,39}$/.test(nonce) || BigInt(nonce) >= 2n ** 128n) throw Error('NONCE')
    const row = await paymentOrder(reg, at, account(payer), nonce)
    if (!row) return null
    return orderResult(reg, at, row)
  }
  const inclusion = readInclusion(reg)
  return {
    snapshot,
    land,
    order,
    inclusion,
    change: governance.change,
    motion: governance.motion,
    transfers: (at: string, end: number) => transfers(reg, pin, at, end),
  }
}

export function landResult(
  center: Point,
  plot: number,
  cx: number,
  cz: number,
  rows: (string | number)[],
  journal: [number, number, number, [number, string, string][], [string, number] | null] | null,
): Land {
  if (rows.length !== 64) throw Error('CHUNK')
  const cells: Point[] = []
  rows.forEach((bits, dz) => {
    const row = BigInt(bits)
    for (let dx = 0; dx < 64; dx++)
      if (row & (1n << BigInt(dx))) cells.push({ x: cx * 64 + dx, z: cz * 64 + dz })
  })
  return {
    center,
    plot,
    cells,
    revealed: cells.some((p) => p.x === center.x && p.z === center.z),
    round: journal && {
      deadline: journal[0],
      closed: journal[1],
      version: journal[2],
      draw: journal[4]?.[0] ?? null,
      entrants: journal[3].map(([resident, wallet, n]) => ({
        resident,
        wallet,
        nonce: BigInt(n).toString(),
      })),
    },
  }
}
export async function orderResult(
  reg: Registry,
  at: string,
  row: NonNullable<Awaited<ReturnType<typeof paymentOrder>>>,
): Promise<Order> {
  const { api } = reg
  const { action, state, round, paid, refund } = row.business
  const block = (await api.rpc.chain.getHeader(at)).number.toNumber()
  if (row.payments.some((p) => p.credit && p.credit.block > block)) throw Error('ORDER_BLOCK')
  return {
    source: row.source,
    action,
    state,
    round,
    opened: row.opened,
    attached: amount(row.attached),
    locked: amount(row.locked),
    paid: amount(paid),
    refund: amount(refund),
    payments: row.payments.map((p) => ({
      purpose: p.purpose,
      recipient: p.recipient,
      value: amount(p.value),
      message: p.message?.[0] ?? null,
      sentAt: p.message?.[1] ?? null,
      credit: p.credit,
    })),
  }
}
// Verify inclusion separately from business settlement. Never trust cached receipt labels.
export function readInclusion(reg: Registry) {
  const { api } = reg
  async function inclusion(at: string, block: string, tx: string) {
    if (![block, tx].every((h) => /^0x[a-f0-9]{64}$/.test(h))) throw Error('RECEIPT')
    const [anchor, head, pinned] = await Promise.all([
      api.rpc.chain.getHeader(at),
      api.rpc.chain.getHeader(await api.rpc.chain.getFinalizedHead()),
      api.rpc.chain.getHeader(block),
    ])
    const height = pinned.number.toNumber()
    if (
      height > Math.min(anchor.number.toNumber(), head.number.toNumber()) ||
      (await api.rpc.chain.getBlockHash(height)).toHex() !== block
    )
      throw Error('BLOCK')
    const { block: body } = await api.rpc.chain.getBlock(block)
    const index = body.extrinsics.findIndex((row) => row.hash.toHex() === tx)
    const row = body.extrinsics[index]
    if (!row?.isSigned) throw Error('TRANSACTION')
    const history = await api.query.system!.events!.at(block)
    const events = Array.from(
      history as unknown as {
        phase: { isApplyExtrinsic: boolean; asApplyExtrinsic: { toNumber(): number } }
        event: { section: string; method: string }
      }[],
    )
      .filter((x) => x.phase.isApplyExtrinsic && x.phase.asApplyExtrinsic.toNumber() === index)
      .map((x) => x.event.section + '.' + x.event.method)
    if (!events.length) throw Error('HISTORY')
    return {
      height,
      index,
      signer: account(row.signer.toString()),
      call: row.method.hash.toHex(),
      events,
    }
  }
  return inclusion
}
