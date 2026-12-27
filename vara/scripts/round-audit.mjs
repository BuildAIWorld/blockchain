// Finalized evidence only. No access to the deployment signer, no submission.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { u8aToHex } from '@polkadot/util'
import { onDev } from './chain.mjs'
import { beacon, payload } from './beacon.mjs'
import { reader, soloPath, journalPath } from './contract-release.mjs'
import reviewed from './foundation-contracts-v32.json' with { type: 'json' }

const digest = (hex) =>
  '0x' + createHash('blake2s256').update(Buffer.from(hex, 'hex')).digest('hex')
const zero = '0x' + '00'.repeat(32)
const sample = '(u32,u32,H256)'
const event = '(H256,u32,u64,u64,u64,u128)'

export async function audit(ctx, solo) {
  const { api, ws, alice } = ctx
  const { pin, peers, verified } = JSON.parse(readFileSync(solo ? soloPath : journalPath, 'utf8'))
  const { at, encode, read } = reader(ctx, peers)
  const hash = await at()
  assert(verified && pin.abi === 32 && !!pin.control === solo)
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
        acc = digest(encode('(H256,' + event + ')', [acc, e]))
      }
    }
    assert.equal(acc, activity)
    const seed = digest(
      Buffer.from('MAW/map/5').toString('hex') +
        encode('(u32,u32,H256,' + sample + ',' + sample + ',u64,u32,[u8;48])', [
          round,
          end,
          activity,
          first,
          last,
          ms,
          pulse,
          sig,
        ]),
    )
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
    })
  }
  return { hash, height, plots, world: pin.root.origin, rounds }
}
if (import.meta.main) {
  const mode = process.argv[2]
  assert(process.argv.length === 3 && ['--solo', '--check'].includes(mode))
  await onDev(async (ctx) =>
    console.log(JSON.stringify(await audit(ctx, mode === '--solo'), null, 2)),
  )
}
