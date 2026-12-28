// BC-0622. Recheck the captured replies, success journals and draws without a live chain or HTTP.
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { decodeAddress } from '@polkadot/util-crypto'
import { TypeRegistry } from '@polkadot/types'
import { bls12_381 } from '@noble/curves/bls12-381'
import lock from './foundation-contracts-v33.json' with { type: 'json' }
const registry = new TypeRegistry()
const scale = (type, value) => registry.createType(type, value).toU8a()
const bytes = (x) => Buffer.from(x.slice(2), 'hex')
const hash = (...parts) =>
  '0x' + parts.reduce((h, x) => h.update(x), createHash('blake2s256')).digest('hex')
const zero = '0x' + '00'.repeat(32)
const pk =
  '83cf0f2896adee7eb8b5f01fcad3912212c437e0073e911fb90022d3e760183c8c4b450b6a0a6c3ac6a5776a2d1064510d1fec758c921cc22b0e17e63aaf4bcb5ed66304de9cf809bd274ca73bab4af5a6e9c76a4bc09e76eae8991ef5ece45a'
const event = '(u32,H256,u8,H256,(H256,u128),u64,u32,u32,H256)'
const sample = '(u32,u32,H256)'
const terrain = (world, t, H, v, S, n, X) =>
  hash('MAW/terrain/33', scale('(H256,u8,u32,u32,u32,H256,u32,H256)', [world, 1, t, H, v, S, n, X]))
function verify(pulse, sig) {
  const msg = Buffer.alloc(8)
  msg.writeBigUInt64BE(BigInt(pulse))
  return bls12_381.verifyShortSignature(
    bytes(sig),
    createHash('sha256').update(msg).digest(),
    Buffer.from(pk, 'hex'),
    { DST: 'BLS_SIG_BLS12381G1_XMD:SHA-256_SSWU_RO_NUL_' },
  )
}
function verifyRound(r, config, txs, receipts) {
  const { t, closed, summary, inputs, witness, moves, entries, orders, logs, world } = r
  const [H, br, v, keys, draw] = closed
  const [ver, O, end, rule, count, X, excess, conflicts, L] = summary
  const [n, A, g0, g2] = inputs
  const [ms, q, sig] = witness
  const { peers } = config.journal
  assert.deepEqual(
    [ver, O, end, rule, count, conflicts, n],
    [1, H - 8, H, v, entries.length, 0, moves.length],
  )
  assert(count <= 64)
  let a = zero,
    x = zero
  const seen = new Set()
  for (const row of moves) {
    assert(!seen.has(row[0]) && row[1] >= O && row[1] < H)
    seen.add(row[0])
    a = hash(bytes(a), scale('(H256,u32,u64,u64,u64,u128)', row))
  }
  assert.equal(a, A)
  const included = new Set()
  for (const [j, e] of entries.entries()) {
    const [index, src, k, id, key, who, b, c, result] = e
    assert(
      index === j &&
        k >= 1 &&
        k <= 4 &&
        src === peers[k === 1 ? 3 : 5] &&
        who > 0 &&
        b >= O &&
        b <= c &&
        c < H,
    )
    assert(!j || entries[j - 1][7] <= c)
    const ref = src + k + id
    assert(!included.has(ref))
    included.add(ref)
    const rows = logs.filter((l) => l[0] === src && l[1] === k && l[2] === id)
    assert.equal(rows.length, 1)
    const [, , , act, token, h, raw, queued] = rows[0]
    assert(queued)
    assert.deepEqual([act, token, h, hash(bytes(raw))], [key, who, b, result])
    const packet = txs.find((z) => z.ids.includes(id))
    const tx = packet?.items ? { ...packet, ...packet.items[packet.ids.indexOf(id)] } : packet
    assert(tx && tx.owner === key[0] && tx.values[0] === key[1])
    const receipt = receipts.find(
      (z) => z.owner === key[0] && z.nonce === key[1] && z.role === tx.role,
    )?.receipt
    assert.equal(receipt[1], 2)
    const val = tx.values
    const resultBytes =
      k === 1
        ? scale('u64', val[1])
        : k === 2
          ? scale(
              'Vec<u64>',
              [...receipt[3]].sort((a, b) => a - b),
            )
          : k === 3
            ? scale('(u64,u8,u32)', [val[2], val[3], val[5]])
            : scale('u64', val[2])
    assert.equal(Buffer.from(resultBytes).toString('hex'), raw.slice(2))
    x = hash('MAW/activity/1', bytes(x), scale(event, e))
  }
  const eligible = logs.filter((l) => l[5] >= O && l[5] < H)
  assert.equal(count, Math.min(64, eligible.length))
  assert.equal(excess, eligible.length - count)
  const omitted = eligible.filter(([src, k, id]) => !included.has(src + k + id))
  assert.equal(omitted.length, excess)
  for (const log of omitted) assert(log[5] >= entries.at(-1)[6] && log[7])
  assert.equal(x, X)
  assert.equal(g0[0], H)
  assert.equal(g2[0], H + 2)
  assert(g0[2] !== zero && g2[2] !== zero)
  assert.equal(q, Math.ceil((ms - 1692803367000) / 3000) + 3)
  const lag = 1692803367000 + (q - 1) * 3000 - ms
  assert(lag >= 6000 && lag < 9000)
  assert.deepEqual(
    keys,
    orders.map((o) => [o.token, o.payer, o.nonce]),
  )
  const entrants = new Map()
  for (const { token, terms, receipt, order } of orders) {
    assert.equal(terms[2], token)
    for (const id of terms[4]) {
      if (!entrants.has(id)) entrants.set(id, [])
      entrants.get(id).push(token)
    }
    assert.equal(order[2], receipt[4] + receipt[5])
    assert.equal(receipt[5], (terms[4].length - receipt[3].length) * terms[3])
    if (receipt[5]) assert(order[5].some((p) => p[0] === 2 && p[2] === receipt[5] && p[4]))
  }
  if (!draw) {
    assert(
      br >= H + 8 &&
        L === null &&
        !sig &&
        orders.every((o) => o.receipt[1] === 3 && !o.receipt[3].length),
    )
    return { t, O, H, br, lag, q, expired: true, targets: entrants.size, awards: [] }
  }
  assert(br >= H + 2 && br < H + 8 && verify(q, sig) && !verify(q + 1, sig))
  const S = hash(
    'MAW/map/5',
    scale('(u32,u32,H256,' + sample + ',' + sample + ',u64,u32,[u8;48])', [
      t,
      H,
      A,
      g0,
      g2,
      ms,
      q,
      sig,
    ]),
  )
  assert.deepEqual(draw, [S, g2[1]])
  assert.equal(terrain(world, t, H, v, S, count, X), L)
  const empty = terrain(world, t, H, v, S, 0, zero)
  const drawAt = (domain, seed, id) => hash(scale('(u8,H256,u32,u64)', [domain, seed, t, id]))
  const awards = []
  for (const [id, players] of [...entrants].sort(([a], [b]) => a - b)) {
    const d0 = drawAt(0, S, id),
      d2 = drawAt(2, S, id)
    let roll = bytes(d0),
      b
    while ((b = roll.find((v) => v < 256 - (256 % players.length))) === undefined)
      roll = bytes(hash(roll))
    const winner = players[b % players.length]
    assert.deepEqual(
      orders.filter((o) => o.receipt[3].includes(id)).map((o) => o.token),
      [winner],
    )
    const R = drawAt(1, L, id),
      other = drawAt(1, empty, id)
    assert.equal(R !== other, !!count)
    awards.push({ id, players, winner, d0, d2, R, other })
  }
  return {
    t,
    O,
    H,
    br,
    lag,
    q,
    S,
    A,
    X,
    L,
    empty,
    count,
    excess,
    omitted,
    moves: n,
    awards,
    expired: false,
  }
}

// Bind every summary to a decoded reply at the same block. Replay is independent
// of RPC availability once the journal has been sealed.
function checkExports(by, config, blocks) {
  const views = new Map(
    by('view').map((v) => [[v.hash, v.role, v.name, v.args].join(':'), v.value]),
  )
  const arg = (type, v) => Buffer.from(scale(type, v)).toString('hex')
  const view = (hash, role, name, args = '') => {
    const key = [hash, role, name, args].join(':')
    assert(views.has(key), key)
    return views.get(key)
  }
  for (const c of by('config')) {
    assert.deepEqual(c.lock, lock)
    assert.deepEqual(c.journal, config.journal)
  }
  for (const r of by('receipt'))
    assert.deepEqual(
      r.receipt,
      view(r.hash, r.role, 'Settlement.Receipt', arg('(H256,u128)', [r.owner, r.nonce])),
    )
  for (const s of by('snapshot')) {
    const get = (name, args = '', role = 4) => view(s.hash, role, name, args)
    assert(blocks.some((b) => b.gear === s.h && b.hash === s.hash))
    assert.deepEqual(s.pool, get('GeographyView.Unallocated'))
    assert.deepEqual(s.supply, get('Estate.Supply', '', 5))
    const plots = [],
      stock = []
    for (let start = 0; ;) {
      const page = get('GeographyView.Page', arg('u64', start))
      plots.push(...page)
      if (page.length < 256) break
      start = page.at(-1)[0] + 1
    }
    assert.deepEqual(s.plots, plots)
    for (let n = 0; n < plots.length; n += 256)
      stock.push(
        ...get(
          'Estate.Page',
          arg(
            'Vec<u64>',
            plots.slice(n, n + 256).map((p) => p[0]),
          ),
          5,
        ),
      )
    assert.deepEqual(stock, s.stock)
    for (const row of s.rows) {
      const a = arg('u64', row.id)
      for (const [key, name] of [
        ['surface', 'SurfaceAt'],
        ['water', 'Watershed'],
        ['habitat', 'Habitat'],
      ])
        assert.deepEqual(row[key], get('WorldSurface.' + name, a))
      const wood = stock[plots.findIndex((p) => p[0] === row.id)][2]
      assert.deepEqual(
        row.climate,
        get(
          'WorldClimate.ProjectCover',
          arg('(u64,([i32;4],i32,i32,u8,bool),u32)', [row.id, row.surface.slice(0, 5), wood]),
          1,
        ),
      )
    }
  }
  for (const r of by('round')) {
    const k = arg('u32', r.t)
    const get = (name, args = k, role = 4) => view(r.hash, role, name, args)
    for (const [key, name] of [
      ['closed', 'WorldAtlas.ClosedRound'],
      ['summary', 'WorldActivity.Summary'],
      ['inputs', 'Rounds.Inputs'],
      ['witness', 'Rounds.Witness'],
    ])
      assert.deepEqual(r[key], get(name))
    for (const [key, name] of [
      ['entries', 'WorldActivity.Entries'],
      ['moves', 'Rounds.Activity'],
    ]) {
      const rows = []
      for (let n = 0; n < r[key].length; n += 32)
        rows.push(...get(name, arg('(u32,u32)', [r.t, n])))
      assert.deepEqual(r[key], rows)
    }
    const logs = []
    for (const role of [3, 5]) {
      const n = get('ActivityLog.Count', '', role)
      for (let j = 0; j < n; j += 32)
        for (const l of get('ActivityLog.Page', arg('u64', j), role))
          logs.push([config.journal.peers[role], ...l])
    }
    assert.deepEqual(r.logs, logs)
    for (const o of r.orders) {
      const a = arg('(H256,u128)', [o.payer, o.nonce])
      for (const [key, name] of [
        ['receipt', 'Receipt'],
        ['order', 'Order'],
        ['terms', 'OrderTerms'],
      ])
        assert.deepEqual(o[key], get('Settlement.' + name, a))
      if (!o.receipt[5]) continue
      const [, , amount, , [id, h]] = o.order[5].find((p) => p[0] === 2)
      const block = blocks.find((b) => b.gear === h)
      const i = block.eventData.findIndex((e) => e[2] === 'UserMessageSent' && e[3][0].id === id)
      assert(i > 0)
      const { source, destination, value } = block.eventData[i][3][0]
      assert.deepEqual(
        [source, destination, value],
        [config.journal.peers[4], o.payer, o.receipt[5]],
      )
      const [, , name, [bank, to, paid]] = block.eventData[i - 1]
      assert.deepEqual(
        [name, bank, Buffer.from(decodeAddress(to)), paid],
        ['Transfer', block.bank, bytes(o.payer), amount],
      )
    }
  }
}
export function audit(files) {
  return auditRecords(
    files.flatMap((p) => readFileSync(p, 'utf8').trim().split('\n').map(JSON.parse)),
  )
}
export function auditRecords(data) {
  const by = (k) => data.filter((d) => d.kind === k)
  const config = by('config')[0]
  assert.deepEqual(config.lock, lock)
  assert(data.every((d) => d.world === config.world))
  const txs = by('final'),
    receipts = by('receipt')
  const blocks = by('block')
  const rpc = new Map(
    by('rpc').map(({ params, reply }) => [params[5] + params[1] + params[2], reply]),
  )
  for (const { role, name, type, hash, args, value } of by('view')) {
    const method = lock[role].headers[name]
    const key = hash + config.journal.peers[role] + method + args
    const raw = rpc.get(key)
    assert.equal(raw?.code.Success, 'Manual')
    const route = lock[role].services.indexOf(name.split('.')[0])
    assert.equal(
      raw.payload.slice(0, 34),
      method.slice(0, 30) + route.toString(16).padStart(2, '0') + '00',
    )
    const payload = bytes(raw.payload).subarray(16)
    const decoded = registry.createType(type, payload)
    assert.equal(decoded.encodedLength, payload.length)
    assert.deepEqual(decoded.toJSON(), value)
  }
  for (const [i, b] of blocks.entries())
    if (i && blocks[i - 1].run === b.run)
      assert.deepEqual([b.n, b.header.parentHash], [blocks[i - 1].n + 1, blocks[i - 1].hash])
  for (const x of txs) {
    const b = blocks.find((b) => b.hash === x.hash)
    assert(b && b.gear === x.h && b.txs.some((z) => z[1] === x.tx), x.name + ' ' + x.h)
    for (const id of x.ids)
      assert(b.eventData.some((e) => e[2] === 'MessageQueued' && e[3][0] === id))
  }
  checkExports(by, config, blocks)
  const rounds = by('round').map((r) => verifyRound(r, config, txs, receipts))
  return {
    world: config.world,
    abi: config.journal.abiHash,
    blocks: blocks.length,
    replies: by('view').length,
    txs: txs.length,
    rounds,
  }
}
if (import.meta.main) {
  const [out, ...files] = process.argv.slice(2)
  const a = audit(files)
  writeFileSync(out, JSON.stringify(a, null, 2) + '\n', { flag: 'wx' })
  console.log('Replayed', a.rounds.length, 'rounds,', a.replies, 'views,', a.txs, 'transactions')
}
