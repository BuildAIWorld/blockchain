// Finalized evidence only. No access to the deployment signer, no submission.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { u8aToHex } from '@polkadot/util'
import { onDev } from './chain.mjs'
import { verifier37 as beacon, payload } from './beacon.mjs'
import { reader, solo38Path as soloPath, diffusionPath } from './contract-release.mjs'
import current from './foundation-contracts-v38.json' with { type: 'json' }
import experiment from './foundation-contracts-v37.json' with { type: 'json' }

const digest = (hex) =>
  '0x' + createHash('blake2s256').update(Buffer.from(hex, 'hex')).digest('hex')
const zero = '0x' + '00'.repeat(32)
const sample = '(u32,u32,H256)'
const event = '(H256,u32,u64,u64,u64,u128)'

export async function audit(ctx, solo) {
  const reviewed = solo ? current : experiment
  const { api, ws, alice } = ctx
  const { pin, peers, verified } = JSON.parse(readFileSync(solo ? soloPath : diffusionPath, 'utf8'))
  const { at, encode, read } = reader(ctx, peers, reviewed)
  const hash = await at()
  assert(verified && pin.abi === (solo ? 38 : 37) && !!pin.control === solo)
  assert.equal(pin.block, (await api.rpc.chain.getBlockHash(1)).toHex())
  const view = await api.at(hash)
  for (const [actor, code] of [
    [peers[4], reviewed[4].codeId],
    [beacon.address, beacon.codeId],
  ]) {
    assert.equal(
      (await view.query.gearProgram.programStorage(actor)).toJSON()?.active?.codeId,
      code,
    )
  }
  const owner = u8aToHex(alice.publicKey)
  const simulate = (actor, data) =>
    ws.send('gear_calculateGasForHandle', [owner, actor, data, 0, true])
  const query = (name, type, params) => read(4, name, type, params, hash)
  const [height, next, , plots] = await query(
    'Rounds.Status',
    '(u32,u32,u32,u64,u128,Vec<u64>,Option<(u32,Vec<u64>,u128)>)',
    encode('u64', 0),
  )
  const rounds = []
  for (let round = 1; round < next; round++) {
    const key = encode('u32', round)
    const [end, closed, version, orders, draw] = await query(
      'WorldAtlas.ClosedRound',
      'Option<(u32,u32,u32,Vec<(u64,H256,u128)>,Option<(H256,u32)>)>',
      key,
    )
    const proof = await query('Rounds.Witness', 'Option<(u64,u32,Option<[u8;48]>)>', key)
    if (!draw) {
      assert(!proof?.[2])
      rounds.push({ round, end, closed, expired: true })
      continue
    }
    const [ms, pulse, sig] = proof
    const available = 1692803367000 + (pulse - 1) * 3000
    assert(available - ms >= 6000 && available - ms < 9000)
    const [count, activity, first, last] = await query(
      'Rounds.Inputs',
      '(u32,H256,Option<' + sample + '>,Option<' + sample + '>)',
      key,
    )
    const rule = await query(
      'Settlement.RuleByVersion',
      'Option<(u32,u32,H256,H256,(u128,u128,u128,u128,u128),(u16,u16,u16,u16,u16),(u32,u32,u32,u32,u32))>',
      encode('u32', version),
    )
    const window = rule[6][1]
    assert.equal(first[0], end)
    assert.equal(last[0], end + 2)
    assert(closed >= last[0] && closed < end + window)
    let acc = zero
    const seen = new Set()
    while (seen.size < count) {
      const rows = await query(
        'Rounds.Activity',
        'Vec<' + event + '>',
        encode('(u32,u32)', [round, seen.size]),
      )
      assert(rows.length > 0 && seen.size + rows.length <= count)
      for (const e of rows) {
        assert(!seen.has(e[0]) && e[1] >= end - window && e[1] < end)
        seen.add(e[0])
        acc = digest(encode('(H256,H256)', [acc, e[0]]))
      }
    }
    assert.equal(acc, activity)
    const summary = await query(
      'WorldActivity.Summary',
      'Option<(u8,u32,u32,u32,u32,H256,u32,u32,Option<H256>)>',
      key,
    )
    assert.deepEqual(summary.slice(0, 4), [2, end - window, end, version])
    const extra = new Set()
    let x = zero
    const domain = (name) => Buffer.from(name).toString('hex')
    while (extra.size < summary[4]) {
      const rows = await query(
        'WorldActivity.Entries',
        'Vec<(u32,H256,u8,H256,(H256,u128),u64,u32,u32,H256)>',
        encode('(u32,u32)', [round, extra.size]),
      )
      assert(rows.length && extra.size + rows.length <= summary[4])
      for (const [index, src, kind, id, , , start, finish, result] of rows) {
        assert.equal(index, extra.size)
        assert(start >= summary[1] && start <= finish && finish < end)
        extra.add(src + kind + id)
        assert.equal(extra.size, index + 1)
        x = digest(
          domain('MAW/activity/2') +
            encode('(H256,H256,u8,H256,H256)', [x, src, kind, id, result]),
        )
      }
    }
    assert.equal(x, summary[5])
    const seed = digest(
      domain('MAW/map/37') +
        encode('(H256,u32,H256,H256,H256,[u8;48])', [
          pin.root.origin, round, activity, first[2], last[2], sig,
        ]),
    )
    const terrain = digest(domain('MAW/terrain/37') + encode('(H256,H256)', [seed, x]))
    assert.equal(terrain, summary[8])
    assert.deepEqual(draw, [seed, last[1]])
    // Verify the archived signature again, with no dependency on current HTTP responses.
    const receipt = await simulate(beacon.address, payload(api, owner, round, pulse, sig))
    assert(receipt.burned > 0)
    if (round === 1) {
      await assert.rejects(simulate(beacon.address, payload(api, owner, round, pulse + 1, sig)))
      const direct =
        reviewed[4].headers['Rounds.Submit'] + encode('(u32,u32,[u8;48])', [round, pulse, sig])
      await assert.rejects(simulate(peers[4], direct))
    }
    rounds.push({
      round,
      end,
      closed,
      orders: orders.length,
      count,
      activity,
      first,
      last,
      ms,
      pulse,
      available,
      sig,
      seed,
      summary,
      terrain,
    })
  }
  return { hash, height, plots, world: pin.root.origin, rounds }
}
export function historicalSolo(args) {
  if (args.length === 1 && args[0] === '--historical-solo-38') return true
  if (args.length === 1 && args[0] === '--historical-check-37') return false
  throw Error('Historical audit requires --historical-solo-38 or --historical-check-37')
}

if (import.meta.main) {
  const solo = historicalSolo(process.argv.slice(2))
  await onDev(async (ctx) => console.log(JSON.stringify(await audit(ctx, solo), null, 2)))
}
