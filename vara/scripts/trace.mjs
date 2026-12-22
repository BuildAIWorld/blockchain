import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { size } from './budget.mjs'

// For this isolated DEV runtime both transaction fees and the Gear fees go to
// the same treasury. Keep value transfers, refundable deposits and tips separate.
export function charge(row, gasPrice) {
  const { bank, balances, opening, closing, fee, events } = row
  const payees = balances.filter(
    ([name, [, amount]]) => name === 'Deposit' && BigInt(amount) === BigInt(fee),
  )
  assert.equal(payees.length, 1, 'ambiguous network fee recipient')
  const treasury = payees[0][1][0]
  assert.notEqual(treasury, bank)
  let paid = 0n,
    deposit = 0n
  for (const [method, args] of balances) {
    if (method === 'Transfer' && args[0] === bank && args[1] === treasury) paid += BigInt(args[2])
    if (method === 'Locked' && row.action === 'upload') deposit += BigInt(args[1])
  }
  assert(paid > 0n && paid % BigInt(gasPrice) === 0n)
  const charged = BigInt(opening) - BigInt(closing) - BigInt(fee) - deposit - BigInt(row.value ?? 0)
  const dispatched = events.filter(([name]) => name === 'MessagesDispatched')
  assert(dispatched.length)
  const count = dispatched.reduce((n, [, [total]]) => n + total, 0)
  return {
    action: row.action,
    fee,
    deposit: String(deposit),
    paidGas: Number(paid / BigInt(gasPrice)),
    simulated: row.gas?.burned,
    messages: count,
    residual: String(charged - paid),
    block: Number(row.height),
    gearBlock: Number(row.gearHeight),
    ms: Math.round(row.elapsed),
  }
}

function settle(trip, tx, blocks, gasPrice) {
  const treasury = tx.balances.find(
    ([name, [, amount]]) => name === 'Deposit' && BigInt(amount) === BigInt(tx.fee),
  )[1][0]
  const signer = tx.events.find(([name]) => name === 'MessageQueued')[1][1]
  let returned = 0n
  trip.followupGas = 0
  trip.followupMessages = 0
  for (const { events } of blocks) {
    for (const [name, args] of events) {
      if (name === 'Transfer' && args[0] === tx.bank && args[1] === treasury)
        trip.followupGas += Number(BigInt(args[2]) / BigInt(gasPrice))
      if (name === 'Transfer' && args[0] === tx.bank && args[1] === signer)
        returned += BigInt(args[2])
      if (name === 'MessagesDispatched') trip.followupMessages += args[0]
    }
  }
  assert(trip.followupGas > 0 && trip.followupMessages > 0)
  trip.returned = String(returned)
  trip.totalGas = trip.paidGas + trip.followupGas
  trip.residual = String(
    BigInt(trip.residual) - returned - BigInt(trip.followupGas) * BigInt(gasPrice),
  )
}

// Isolated chains only. Batch rows describe the full transaction. Do not divide
// batch costs by the number of dispatches or treat a pending timer as a refund.
function foundationReport(env, rows, deployments, actions) {
  const ready = rows.find((r) => r.kind === 'ready')
  assert(ready && ready.clock[0] > 0)
  const expected = ready.programs.filter((p) => !/^0x0+$/.test(p))
  assert.equal(expected.length, deployments.length)
  const units = deployments.map((r, i) => {
    assert.equal(r.id, expected[i])
    assert.equal(r.limit, env.limit.codeLen)
    assert.equal(actions[i].action, 'upload')
    assert.equal(r.codeId, actions[i].codeId)
    assert.equal(r.bytes, actions[i].bytes)
    return { codeId: r.codeId, rawBytes: r.bytes, installedBytes: r.instrumented, ...size(r) }
  })
  const receipts = []
  const stages = ['attest', 'activate']
  if (env.profile !== 'isolated-colocated') stages.push('initial-stock')
  const count = deployments.length + stages.length
  for (const tx of actions.slice(0, count)) receipts.push(charge(tx, env.gasPrice))
  assert.deepEqual(
    receipts.slice(deployments.length).map((r) => r.action),
    stages,
  )
  assert(receipts.every((r) => r.residual === '0'))
  const bootstrapGas = receipts.reduce((n, r) => n + r.paidGas, 0)
  const bootstrapMessages = receipts.reduce((n, r) => n + r.messages, 0)
  const funding = new Set(['fund-test-wallet', 'prepare-voters'])
  const otherActions = actions.slice(count).filter((tx) => !funding.has(tx.action))
  for (const tx of otherActions) {
    const receipt = charge(tx, env.gasPrice)
    if (tx.action === 'WorldExploration.MoveAndRegister') {
      const round = rows.find((r) => r.kind === 'round')
      assert.equal(round?.settlement?.[1], 2)
      settle(receipt, tx, round.blocks, env.gasPrice)
    }
    if (receipt.residual !== '0') receipt.unreconciled = true
    receipts.push(receipt)
  }
  assert(rows.some((r) => r.kind === 'checked'))
  return {
    env,
    units,
    receipts,
    bootstrapGas,
    bootstrapMessages,
    bootstrapTransactions: count,
    unreconciled: receipts.filter((r) => r.unreconciled).map((r) => r.block),
  }
}
export function report(log) {
  const rows = log
    .split(/\r?\n/)
    .filter((s) => s.startsWith('M004 ') || s.startsWith('{"kind":'))
    .map((s) => JSON.parse(s.replace(/^M004 /, '')))
  const [env] = rows
  assert.equal(env.kind, 'environment')
  assert.equal(rows.filter((r) => r.kind === 'environment').length, 1)
  const deployments = rows.filter((r) => r.kind === 'instrumentation')
  const actions = rows.filter((r) => r.kind === 'transaction')
  if (['world', 'isolated-lock', 'isolated-colocated'].includes(env.profile))
    return foundationReport(env, rows, deployments, actions)
  assert(['social', 'release'].includes(env.profile))
  assert.equal(deployments.length, env.profile === 'release' ? 5 : 4)
  assert.equal(actions.filter((r) => r.action === 'upload').length, deployments.length)
  const units = deployments.map((r) => {
    const tx = actions.find((a) => a.codeId === r.codeId && a.id === r.id)
    assert(tx && tx.bytes === r.bytes && env.limit.codeLen === r.limit)
    return { codeId: r.codeId, rawBytes: r.bytes, installedBytes: r.instrumented, ...size(r) }
  })
  const receipts = actions.map((r) => charge(r, env.gasPrice))
  const activation = receipts.findIndex((a) => a.action === 'activation')
  assert.equal(activation, deployments.length + 1)
  assert.equal(receipts[activation - 1].action, 'binding')
  if (env.profile === 'social') {
    const last = rows.at(-1)
    assert(last.kind === 'checked' && last.settled?.[6] === 2)
    const tx = actions.at(-1)
    assert.equal(tx.action, 'moveAndRegister')
    settle(receipts.at(-1), tx, last.blocks, env.gasPrice)
  }
  assert(
    receipts.every((receipt) => receipt.residual === '0'),
    'unreconciled payer balance',
  )
  return {
    env,
    units,
    receipts,
    bootstrapGas: receipts.slice(0, activation + 1).reduce((sum, a) => sum + a.paidGas, 0),
  }
}
if (import.meta.main)
  console.log(JSON.stringify(report(readFileSync(process.argv[2], 'utf8')), null, 2))
