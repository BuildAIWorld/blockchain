// Append-only, hash-pinned observations. One run is one file, including failed attempts.
import { openSync, writeSync, closeSync } from 'node:fs'
import assert from 'node:assert/strict'
import { u8aToHex } from '@polkadot/util'
import surface8 from './foundation-contracts-v44.json' with { type: 'json' }
import autonomous from './foundation-contracts-v43.json' with { type: 'json' }
import positions from './foundation-contracts-v42-positions.json' with { type: 'json' }
import latest from './foundation-contracts-v38.json' with { type: 'json' }
import current from './foundation-contracts-v37.json' with { type: 'json' }
import legacy from './foundation-contracts-v33.json' with { type: 'json' }
import { reader } from './contract-release.mjs'

export const statusType = '(u32,u32,u32,u64,u128,Vec<u64>,Option<(u32,Vec<u64>,u128)>)'
export const types = {
  summary: 'Option<(u8,u32,u32,u32,u32,H256,u32,u32,Option<H256>)>',
  entries: 'Vec<(u32,H256,u8,H256,(H256,u128),u64,u32,u32,H256)>',
  log: 'Vec<(u8,H256,(H256,u128),u64,u32,Bytes,Option<H256>)>',
  plot: 'Vec<(u64,u64,bool,i8,u32,u32,[u32;2],u8)>',
  stock: 'Vec<Option<(u64,u64,u32,u32,bool)>>',
  receipt: 'Option<(u8,u8,u32,Vec<u64>,u128,u128,u32)>',
  order:
    'Option<(H256,u32,u128,Option<(H256,u32)>,u128,Vec<(u8,H256,u128,u32,Option<(H256,u32)>)>)>',
  terms: 'Option<(u32,u32,u64,u128,Vec<u64>,u32,u32,H256,Vec<u8>)>',
  closed: 'Option<(u32,u32,u32,Vec<(u64,H256,u128)>,Option<(H256,u32)>)>',
  inputs: '(u32,H256,Option<(u32,u32,H256)>,Option<(u32,u32,H256)>)',
  witness: 'Option<(u64,u32,Option<[u8;48]>)>',
  movement: 'Vec<(H256,u32,u64,u64,u64,u128)>',
}
export function capture(ctx, checked, run) {
  const { api, ws } = ctx
  const { journal, hash, installed } = checked
  const { peers, pin } = journal
  const world = pin.root.origin
  assert.match(run, /^[A-Za-z0-9]+$/)
  const lock = new Map([
    [33, legacy], [37, current], [38, latest], [42, positions], [43, autonomous], [44, surface8],
  ]).get(pin.abi)
  assert(lock, 'Unknown capture ABI')
  const path = '.local/terrain-' + pin.abi + '-' + world + '-' + run + '-chain.jsonl'
  const fd = openSync(path, 'wx', 0o600)
  const emit = (kind, data) =>
    writeSync(
      fd,
      JSON.stringify({ kind, run, world, ...data }, (_, v) =>
        typeof v === 'bigint' ? v.toString() : v,
      ) + '\n',
    )
  emit('config', {
    hash,
    journal,
    installed,
    lock,
    node: process.version,
    runtime: api.runtimeVersion.specVersion.toNumber(),
    price: api.consts.gearBank.gasMultiplier.toJSON().valuePerGas,
    limit: api.consts.gearGas.blockGasLimit.toNumber(),
  })
  const wrapped = {
    send: async (method, params) => {
      const reply = await ws.send(method, params)
      emit('rpc', { method, params, reply })
      return reply
    },
  }
  const r = reader({ ...ctx, ws: wrapped }, peers, lock)
  const { encode, at, height } = r
  const read = async (role, name, type, args = '', anchor) => {
    const hash = anchor ?? (await at())
    const value = await r.read(role, name, type, args, hash)
    emit('view', { hash, role, name, type, args, value })
    return value
  }
  let cursor,
    pending = Promise.resolve(),
    error
  const block = async (n) => {
    const hash = (await api.rpc.chain.getBlockHash(n)).toHex()
    const view = await api.at(hash)
    const [h, header, events, body, bank] = await Promise.all([
      view.query.gear.blockNumber(),
      api.rpc.chain.getHeader(hash),
      view.query.system.events(),
      api.rpc.chain.getBlock(hash),
      view.query.gearBank.bankAddress(),
    ])
    const rows = events.filter(({ event: e }) =>
      ['gear', 'balances', 'transactionPayment', 'gearBank'].includes(e.section),
    )
    const eventData = rows.map(({ phase, event: e }) => [
      phase.isApplyExtrinsic ? phase.asApplyExtrinsic.toNumber() : -1,
      e.section,
      e.method,
      e.data.toJSON(),
      e.data.toHex(),
    ])
    const txs = body.block.extrinsics.flatMap((x, i) =>
      x.isSigned
        ? [[i, x.hash.toHex(), x.signer.toString(), x.method.section, x.method.method]]
        : [],
    )
    const fees = rows.map((r) => r.event).filter((e) => e.method === 'TransactionFeePaid')
    const payee = rows
      .map((r) => r.event)
      .find(
        (e) =>
          e.section === 'balances' &&
          e.method === 'Deposit' &&
          fees.some((f) => f.data[1].eq(e.data[1])),
      )?.data[0]
    const charge = payee
      ? rows
          .map((r) => r.event)
          .filter(
            (e) =>
              e.section === 'balances' &&
              e.method === 'Transfer' &&
              String(e.data[0]) === String(bank) &&
              e.data[1].eq(payee),
          )
          .reduce((s, e) => s + e.data[2].toBigInt(), 0n)
      : null
    emit('block', {
      n,
      hash,
      gear: h.toNumber(),
      header: header.toJSON(),
      txs,
      eventData,
      bank: bank.toString(),
      payee: payee?.toString(),
      charge,
    })
  }
  const sync = async () => {
    if (error) throw error
    const head = (await api.rpc.chain.getHeader(await at())).number.toNumber()
    cursor ??= head
    while (cursor <= head) {
      await block(cursor)
      cursor++
    }
  }
  let timer
  async function start() {
    await sync()
    timer = setInterval(() => {
      pending = pending.then(sync).catch((e) => {
        error = e
      })
    }, 1500)
  }
  async function stop() {
    clearInterval(timer)
    try {
      await pending
      await sync()
    } finally {
      closeSync(fd)
    }
  }
  const status = (anchor) =>
    read(
      4,
      'Rounds.Status',
      pin.abi >= 42 ? statusType.replaceAll('Vec<u64>', 'Vec<(i32,i32)>') : statusType,
      encode('u64', 0),
      anchor,
    )
  async function snapshot(label, hash, watch, all = false) {
    assert.equal(pin.abi, 33)
    const h = await height(hash)
    const q = (name, type, args = '', role = 4) => read(role, name, type, args, hash)
    const plots = []
    for (let start = 0; ; ) {
      const page = await q('GeographyView.Page', types.plot, encode('u64', start))
      plots.push(...page)
      if (page.length < 256) break
      start = page.at(-1)[0] + 1
    }
    const pool = await q('GeographyView.Unallocated', '[u64;2]')
    const supply = await q('Estate.Supply', 'Vec<(u8,u64,u64,u64,u64,u64,u64,u64)>', '', 5)
    const stock = []
    for (let i = 0; i < plots.length; i += 256)
      stock.push(
        ...(await q(
          'Estate.Page',
          types.stock,
          encode(
            'Vec<u64>',
            plots.slice(i, i + 256).map((p) => p[0]),
          ),
          5,
        )),
      )
    const rows = []
    const selected = plots.filter((p) => all || watch.has(p[0]))
    for (let i = 0; i < selected.length; i += 4) {
      rows.push(
        ...(await Promise.all(
          selected.slice(i, i + 4).map(async ([id]) => {
            const args = encode('u64', id)
            const surface = await q(
              'WorldSurface.SurfaceAt',
              'Option<([i32;4],i32,u16,u8,bool,i8,i16,i16)>',
              args,
            )
            const habitat = await q('WorldSurface.Habitat', 'Option<(u8,u8,i16)>', args)
            const water = await q(
              'WorldSurface.Watershed',
              'Option<([i8;4],u8,Option<i16>,Option<(u8,i16)>)>',
              args,
            )
            const wood = stock[plots.findIndex((p) => p[0] === id)]?.[2]
            const climate =
              wood === undefined
                ? null
                : await q(
                    'WorldClimate.ProjectCover',
                    'Option<(u32,u32,u8,i16,(i16,u8,u16,u16,u16,i16,u8),[u16;5])>',
                    encode('(u64,([i32;4],i32,i32,u8,bool),u32)', [id, surface.slice(0, 5), wood]),
                    1,
                  )
            return { id, surface, habitat, water, climate }
          }),
        )),
      )
    }
    emit('snapshot', { label, hash, h, plots, pool, supply, stock, rows })
    console.log('Snapshot', label, h, plots.length, rows.length)
    return { plots, stock, rows }
  }
  return {
    emit,
    transport: wrapped,
    path,
    start,
    stop,
    at,
    read,
    encode,
    height,
    status,
    snapshot,
    check: () => {
      if (error) throw error
    },
  }
}

// Repeat a full final observation without a signer or any new game action.
if (import.meta.main) {
  const { onDev } = await import('./chain.mjs')
  const { inspectActivity } = await import('./activity-deploy.mjs')
  const [root, run] = process.argv.slice(2)
  assert.equal(process.argv.length, 4)
  await onDev(async (ctx) => {
    const checked = await inspectActivity(ctx)
    assert.equal(checked.journal.pin.root.origin, root)
    const ev = capture(ctx, checked, run)
    await ev.start()
    try {
      const hash = await ev.at()
      const [, next, end] = await ev.status(hash)
      assert(next > 1 && !end)
      await ev.snapshot('followup', hash, new Set(), true)
    } finally {
      await ev.stop()
    }
  })
}
