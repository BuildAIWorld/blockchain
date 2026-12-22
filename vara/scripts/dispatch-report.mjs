// Gear 2.2.1 logs include RPC simulations and block production. Only take queue
// execution between runtime boundaries, then join by full finalized block hash.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { blake2AsHex, decodeAddress } from '@polkadot/util-crypto'
import { hexToU8a, stringToU8a, u8aConcat, u8aToHex } from '@polkadot/util'
import { trialCode } from './stack-boundary.mjs'
import { deployedCode } from '../dist/foundationHeaders.js'
import { report } from './trace.mjs'

export function journals(text, signalBlocks = new Set()) {
  const result = []
  let block, current, base
  for (const line of text.split(/\r?\n/)) {
    const start = line.match(/Queue and tasks processing of gear block #(\d+) with /)
    if (start) {
      assert(!block, 'unclosed block')
      block = { kind: 'journal', gear: Number(start[1]), calls: [] }
      continue
    }
    if (!block) continue
    const sealed = line.match(/Pre-sealed block for proposal at (\d+)\. Hash now (0x[0-9a-f]{64})/)
    if (sealed) {
      assert(block.total > 0)
      if (block.calls.length) result.push({ ...block, height: Number(sealed[1]), hash: sealed[2] })
      block = undefined
      continue
    }
    if (block.total !== undefined) continue
    const end = line.match(/(\d+) burned in gear block #(\d+)/)
    if (end) {
      assert.equal(Number(end[2]), block.gear)
      block.total = Number(end[1])
      current = undefined
      continue
    }
    const task = line.match(/Processing task: SendDispatch\((0x[0-9a-f]{64})\)/)
    if (task) {
      assert(!block.timer && !current)
      block.timer = task[1]
    }
    const spent = line.match(/gas_provider::internal: Spent (\d+) of gas/)
    if (spent && block.timer && !current) {
      assert.equal(block.timerGas, undefined)
      block.timerGas = Number(spent[1])
    }
    const q = line.match(/QueueProcessing message \((\w+)\): (0x[0-9a-f]{64}) to (0x[0-9a-f]{64}) /)
    if (q) {
      current = { type: q[1], id: q[2], to: q[3] }
      base = undefined
      const limit = line.match(/gas_limit: (\d+), gas_allowance: (\d+)/)
      if (limit) {
        current.limit = Number(limit[1])
        current.allowance = Number(limit[2])
      }
      block.calls.push(current)
      continue
    }
    if (current && signalBlocks.has(block.gear)) {
      // Retain only logical Gear page numbers. The process address stays local.
      if (line.includes('Initialize lazy-pages')) {
        assert.equal(base, undefined)
        assert(line.includes('page_sizes: [65536, 16384]'))
        const [, costs, origin] = line.match(/costs: \[([\d, ]+)\], wasm_mem_addr: Some\((\d+)\)/)
        base = BigInt(origin)
        current.signals = { costs: costs.split(',').map(Number).slice(0, 3), reads: [], writes: [] }
      }
      if (line.includes('gear_lazy_pages::signal: Interrupted')) {
        const [, address, write] = line.match(
          /fault_addr: (0x[\da-f]+), is_write: Some\((true|false)\)/,
        )
        const offset = BigInt(address) - base
        assert(offset >= 0n && offset < 2n ** 32n)
        const page = Number(offset / 16384n)
        const { reads, writes } = current.signals
        assert(!writes.includes(page))
        if (write === 'true') writes.push(page)
        else reads.push(page)
      }
    }
    const initial = line.match(/set_global_val, name=gear_gas, value=I64\((\d+)\), result=Ok/)
    if (initial && current) {
      assert.equal(current.initial, undefined)
      current.initial = Number(initial[1])
    }
    const trap = line.match(/Dispatch outcome trap: (0x[0-9a-f]{64})/)
    if (trap) {
      assert.equal(current?.id, trap[1])
      current.trap = true
    }
    if (current?.trap && line.includes('Not enough gas to handle program data'))
      current.reason = 'Not enough gas to handle program data'
    const burn = line.match(/manager::journal: Burned: (\d+) from: (0x[0-9a-f]{64})/)
    if (burn) {
      assert.equal(current?.id, burn[2])
      assert.equal(current.gas, undefined)
      current.gas = Number(burn[1])
      continue
    }
    const pages = line.match(/accessed pages numbers = \[(.*)\]/)
    if (pages && current) {
      assert.equal(current.pages, undefined)
      current.pages = Array.from(pages[1].matchAll(/Page\((\d+)\)/g), ([, id]) => Number(id))
    }
  }
  return result
}

const digest = /^0x[0-9a-f]{64}$/
export function pageDelta(before, after) {
  assert.equal(before.address, after.address)
  assert.equal(before.codeId, after.codeId)
  assert.equal(before.infix, after.infix)
  function index(program) {
    const map = new Map()
    for (const { id, bytes, hash } of program.pages) {
      assert(Number.isSafeInteger(id) && id >= 0 && !map.has(id))
      assert.equal(bytes, 16384)
      assert(digest.test(hash))
      map.set(id, hash)
    }
    return map
  }
  const a = index(before),
    b = index(after)
  return {
    added: [...b.keys()].filter((id) => !a.has(id)),
    removed: [...a.keys()].filter((id) => !b.has(id)),
    changed: [...a.keys()].filter((id) => b.has(id) && b.get(id) !== a.get(id)),
    netBytes: (b.size - a.size) * 16384,
  }
}

// The native transfer sends a user message. A status for its automatic reply
// must remain visible separately from the original player's dispatch.
export function matchBlock(tx, journal, roles) {
  assert.equal(journal.hash, tx.hash)
  if (tx.gearHeight !== undefined) assert.equal(journal.gear, Number(tx.gearHeight))
  assert.equal(journal.height, Number(tx.height ?? tx.number))
  const events = tx.events
  const dispatched = events.filter(([name]) => name === 'MessagesDispatched')
  assert.equal(dispatched.length, 1)
  const [count, statuses] = dispatched[0][1]
  assert.equal(count, journal.calls.length)
  const replies = new Map()
  for (const [name, [msg]] of events) {
    if (name === 'MessageQueued') {
      assert.equal(statuses[msg], 'Success')
      assert(journal.calls.some((call) => call.id === msg))
    }
    if (name === 'UserMessageSent' && !msg.details && BigInt(msg.value) > 0n)
      replies.set(blake2AsHex(u8aConcat(stringToU8a('reply'), hexToU8a(msg.id))), msg)
  }
  const failed = Object.keys(statuses).filter((id) => statuses[id] !== 'Success')
  for (const id of failed) {
    assert.equal(statuses[id], 'Failed')
    assert(replies.has(id), 'unexplained dispatch failure')
    const call = journal.calls.find((c) => c.id === id)
    const payment = replies.get(id)
    assert.equal(call?.to, payment.source)
    const transfers = tx.balances.filter(
      ([name, [from, to, value]]) =>
        name === 'Transfer' &&
        from === tx.bank &&
        u8aToHex(decodeAddress(to)) === payment.destination &&
        BigInt(value) === BigInt(payment.value),
    )
    assert.equal(transfers.length, 1, 'missing or ambiguous payment credit')
    assert.equal(call?.type, 'Reply')
    assert.equal(call.limit, 0)
    assert.equal(call.gas, 0)
    assert.equal(call.reason, 'Not enough gas to handle program data')
  }
  if (journal.timer) {
    assert.equal(journal.timer, journal.calls[0].id)
    assert.equal(roles.get(journal.calls[0].to), tx.kind === 'expiry' ? 'resident' : 'world')
    const reply = blake2AsHex(u8aConcat(stringToU8a('reply'), hexToU8a(journal.timer)))
    const call = journal.calls.find((c) => c.id === reply)
    assert.equal(call?.to, journal.calls[0].to)
    assert.equal(call.type, 'Reply')
    if (tx.kind === 'expiry') {
      const [handle] = journal.calls
      assert.equal(journal.calls.length, 2)
      assert.equal(handle.type, 'Handle')
      assert.equal(call.limit, handle.limit - handle.gas)
      assert(call.gas > 0 && call.gas <= call.limit)
      assert(!call.trap)
    } else {
      assert.equal(call.limit, 0)
      assert.equal(call.gas, 0)
      assert.equal(call.reason, 'Not enough gas to handle program data')
      failed.push(reply)
    }
  }
  let gas = 0
  const calls = journal.calls.map((call) => {
    assert(digest.test(call.id) && roles.has(call.to))
    assert(Number.isSafeInteger(call.gas) && call.gas >= 0)
    assert.equal(!!call.trap, failed.includes(call.id))
    const entry =
      call.initial === undefined ? undefined : Math.min(call.limit, call.allowance) - call.initial
    if (entry !== undefined) assert(Number.isSafeInteger(entry) && entry >= 0 && entry <= call.gas)
    if (call.pages) {
      assert.equal(call.pages.length, new Set(call.pages).size)
      assert(call.pages.every((p) => Number.isSafeInteger(p) && p >= 0))
    }
    gas += call.gas
    return {
      role: roles.get(call.to),
      type: call.type,
      entry,
      gas: call.gas,
      pages: call.pages,
      failed: failed.includes(call.id),
    }
  })
  assert(journal.total >= gas)
  return { height: journal.height, calls, gas, failed, timerGas: journal.timerGas ?? 0 }
}

export function comparePages(a, b, actors) {
  const changed = {}
  for (const snapshot of [a, b]) {
    assert.equal(snapshot.programs.length, actors.length)
    for (const [i, actor] of actors.entries()) {
      const row = snapshot.programs[i]
      assert.equal(row.address, actor.address)
      assert.equal(row.codeId, actor.codeId)
      assert.equal(row.pkg, actor.pkg)
    }
  }
  for (const [i, actor] of actors.entries()) {
    const d = pageDelta(a.programs[i], b.programs[i])
    if (d.changed.length || d.added.length || d.removed.length) changed[actor.pkg] = d
  }
  return changed
}

export function dispatchReport(rows, stack = false) {
  const base = report(rows.map((x) => JSON.stringify(x)).join('\n'))
  assert.equal(base.env.profile, 'world')
  const all = (kind) => rows.filter((r) => r.kind === kind)
  const ready = all('ready')[0]
  const actors = (stack ? trialCode : deployedCode).map(({ pkg, codeId }, i) => {
    assert.equal(base.units[i].codeId, codeId)
    return { pkg, codeId, address: ready.programs[i] }
  })
  const roles = new Map(actors.map(({ address, pkg }) => [address, pkg]))
  assert.equal(roles.size, 10)
  const lookup = new Map(all('journal').map((j) => [j.hash, j]))
  assert.equal(lookup.size, all('journal').length)
  const pages = all('pages')
  let last = pages.shift()
  assert.equal(last.action, 'ready')
  function part(tx, label) {
    const journal = lookup.get(tx.hash)
    assert(journal, 'missing dispatch trace for ' + label)
    lookup.delete(tx.hash)
    const block = matchBlock(tx, journal, roles)
    assert(block.calls.every((call) => call.failed || (call.entry !== undefined && call.pages)))
    const next = pages.shift()
    assert.equal(next.at, tx.hash)
    assert.equal(next.action, label)
    block.changes = comparePages(last, next, actors)
    last = next
    return block
  }
  const [round] = all('round')
  assert.equal(all('round').length, 1)
  const after = all('transaction').slice(base.bootstrapTransactions)
  assert.deepEqual(
    after.filter((tx) => tx.action !== 'fund-test-wallet').map((tx) => tx.action),
    [
      'Birth.Apply',
      'WorldMobility.Move',
      'Conversation.Say',
      'Operations.Buy',
      'Operations.Harvest',
      'Operations.Harvest',
      'Operations.PrepareLand',
      'WorldExploration.MoveAndRegister',
      ...Array(4).fill('Residents.Handover'),
    ],
  )
  const receipts = base.receipts.slice(base.bootstrapTransactions)
  const actions = []
  for (const tx of after) {
    if (tx.action === 'fund-test-wallet') {
      const next = pages.shift()
      assert.equal(next.at, tx.hash)
      assert.deepEqual(comparePages(last, next, actors), {})
      last = next
      continue
    }
    const cost = receipts.shift()
    assert.equal(cost.action, tx.action)
    const stages = [part(tx, tx.action)]
    if (tx.action === 'WorldExploration.MoveAndRegister') {
      for (const b of round.blocks) stages.push(part(b, 'round'))
    }
    const charged = cost.totalGas ?? cost.paidGas
    const dispatched = stages.reduce((n, b) => n + b.gas, 0)
    assert.equal(charged, dispatched + stages.reduce((n, b) => n + b.timerGas, 0))
    assert.equal(
      stages.flatMap((b) => b.calls).length,
      cost.messages + (cost.followupMessages ?? 0),
    )
    actions.push({
      action: tx.action,
      charged,
      dispatched,
      otherGas: charged - dispatched,
      residual: cost.residual,
      stages,
    })
  }
  assert.equal(receipts.length, 0)
  assert.equal(pages.length, 0)
  assert.equal(lookup.size, 0)
  return actions
}

if (import.meta.main) {
  const rows = readFileSync(process.argv[2], 'utf8')
    .split(/\r?\n/)
    .filter((s) => s.startsWith('M004 ') || s.startsWith('{"kind":'))
    .map((s) => JSON.parse(s.replace(/^M004 /, '')))
  if (process.argv[3]) {
    const hashes = new Set(
      rows.filter((x) => x.kind === 'pages' && x.action !== 'ready').map((r) => r.at),
    )
    rows.push(...journals(readFileSync(process.argv[3], 'utf8')).filter((j) => hashes.has(j.hash)))
    dispatchReport(rows)
    for (const row of rows) console.log(JSON.stringify(row))
  } else console.log(JSON.stringify(dispatchReport(rows), null, 2))
}
