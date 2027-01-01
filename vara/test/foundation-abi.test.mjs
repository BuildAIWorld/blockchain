import assert from 'node:assert/strict'
import test from 'node:test'
import { blake2AsHex } from '@polkadot/util-crypto'
import { checkAllTerrain, checkGrid2, checkTiles, checkCompactWorld, checkMetadata } from '../scripts/foundation-abi.mjs'
import currentLock from '../scripts/foundation-contracts-v45.json' with { type: 'json' }
import surface8 from '../scripts/foundation-contracts-v44.json' with { type: 'json' }
import released from '../scripts/foundation-contracts-v43.json' with { type: 'json' }
import previous from '../scripts/foundation-contracts-v31.json' with { type: 'json' }
import reviewed from '../scripts/foundation-contracts-v32.json' with { type: 'json' }
import numbered from '../scripts/foundation-contracts-v34.json' with { type: 'json' }
import compact from '../scripts/foundation-contracts-v35.json' with { type: 'json' }

import tiles from '../scripts/foundation-contracts-v36.json' with { type: 'json' }

import grid2 from '../scripts/foundation-contracts-v37.json' with { type: 'json' }

import allTerrain from '../scripts/foundation-contracts-v38.json' with { type: 'json' }

test('ABI 45 evidence and the historical ABI 42 relay cannot share a journal', async () => {
  const { reviewedDeployment, reviewedJournal, legacyJournal } = await import('../scripts/sdk-pins.mjs')
  const pin = reviewedDeployment()
  const peers = pin.codes.map((code) =>
    blake2AsHex('0x' + Buffer.from('program_from_user').toString('hex') + code.slice(2) + pin.root.origin.slice(2)),
  )
  const row = { verified: true, first: pin.block, pin, peers }
  assert.throws(() => legacyJournal(row))
  assert.deepEqual(reviewedJournal(row), { pin, peers })
  const { default: old } = await import('../scripts/game-dev-v38-solo.json', { with: { type: 'json' } })
  for (const mutate of [
    (j) => { j.verified = false },
    (j) => { j.first = pin.network },
    (j) => { j.pin = old },
    (j) => { j.pin.root.origin = old.root.origin },
    (j) => { j.pin.centers.reverse() },
    (j) => { j.peers[0] = old.root.address },
    (j) => { j.peers[4] = peers[5] },
    (j) => { j.peers.pop() },
  ]) {
    const changed = structuredClone(row)
    mutate(changed)
    assert.throws(() => reviewedJournal(changed))
  }
})

test('current solo commands and historical audit modes are disjoint before any RPC', async () => {
  const { requireSolo } = await import('../scripts/sdk-pins.mjs')
  const { historicalSolo } = await import('../scripts/round-audit.mjs')
  const { reader } = await import('../scripts/contract-release.mjs')
  assert.throws(() => reader({}, []), /explicit ABI/)
  requireSolo(['--solo'])
  for (const args of [[], ['--check'], ['--solo', '--check'], ['--historical-solo-38'], ['--historical-check-37']])
    assert.throws(() => requireSolo(args))
  assert.equal(historicalSolo(['--historical-solo-38']), true)
  assert.equal(historicalSolo(['--historical-check-37']), false)
  for (const args of [[], ['--solo'], ['--check'], ['--historical-solo-38', '--solo']])
    assert.throws(() => historicalSolo(args))
})

test('ABI 38 changes World and Land together and keeps other routes pinned', () => {
  checkAllTerrain(grid2, allTerrain)
  for (const role of [4, 5]) {
    const mixed = structuredClone(allTerrain)
    mixed[role].headers = grid2[role].headers
    assert.throws(() => checkAllTerrain(grid2, mixed))
  }
})

test('ABI 37 changes only the grid readers, retired methods and round routes', () => {
  checkGrid2(tiles, grid2)
  for (const mutate of [
    rows => rows[4].services.reverse(),
    rows => rows[4].headers['Rounds.Evidence'] = '0x00',
    rows => rows[4].headers['Rounds.Submit'] = tiles[4].headers['Rounds.Submit'],
    rows => rows[4].headers['WorldTiles.Cells'] = '0x00',
    rows => rows[1].codeId = tiles[1].codeId,
    rows => rows[3].bytes++,
  ]) {
    const rows = structuredClone(grid2)
    mutate(rows)
    assert.throws(() => checkGrid2(tiles, rows))
  }
})

test('ABI 36 replaces only the last World service with a bounded query', () => {
  checkTiles(compact, tiles)
  for (const mutate of [
    rows => rows[4].services.reverse(),
    rows => rows[3].bytes++,
    rows => rows[4].headers['WorldTiles.Cells'] = '0x00',
    rows => rows[4].headers['WorldPlotNumbers.Number'] = '0x00',
    rows => rows[4].codeId = compact[4].codeId,
  ]) {
    const rows = structuredClone(tiles)
    mutate(rows)
    assert.throws(() => checkTiles(compact, rows))
  }
})

test('ABI 35 preserves every peer and replaces only the two World query service IDs', () => {
  checkCompactWorld(numbered, compact)
  const before = numbered[4].headers
  const after = compact[4].headers
  const changed = Object.keys(before).filter((name) => before[name] !== after[name])
  assert.deepEqual(changed, [
    'WorldAtlas.Chunk', 'WorldAtlas.ClosedRound', 'WorldAtlas.Origin',
    'GeographyView.Page', 'GeographyView.Territory', 'GeographyView.Unallocated',
  ])
  for (const name of changed) {
    assert.equal(after[name].slice(26), before[name].slice(26))
    const reverted = structuredClone(compact)
    reverted[4].headers[name] = before[name]
    assert.throws(() => checkCompactWorld(numbered, reverted))
  }
  for (const corrupt of [
    (rows) => (rows[1].codeId = '0x00'),
    (rows) => rows[4].services.reverse(),
    (rows) => delete rows[4].headers['WorldPlotNumbers.Position'],
  ]) {
    const rows = structuredClone(compact)
    corrupt(rows)
    assert.throws(() => checkCompactWorld(numbered, rows))
  }
})

test('ABI 44 changes the two resource views and keeps all other peer routes stable', () => {
  assert.equal(surface8.length, released.length)
  for (const [role, old] of released.entries()) {
    const next = surface8[role]
    if (role !== 4 && role !== 5) {
      assert.deepEqual(next, old)
      continue
    }
    assert.notEqual(next.codeId, old.codeId)
    assert.equal(next.pkg, old.pkg)
    assert.deepEqual(next.services, old.services)
    const view = role === 4 ? 'GeographyView.' : 'Estate.'
    const methods = Object.keys(old.headers).map(k =>
      k === 'GeographyView.Unallocated' ? 'GeographyView.Generated' : k,
    )
    assert.deepEqual(Object.keys(next.headers).sort(), methods.sort())
    for (const key of methods)
      assert.equal(next.headers[key] !== old.headers[key], key.startsWith(view), key)
  }
})

test('ABI 45 adds only the geographic offset query and updates the child code pins', () => {
  assert.equal(currentLock.length, surface8.length)
  for (const [role, old] of surface8.entries()) {
    const next = currentLock[role]
    if (role !== 4 && role !== 5) {
      assert.deepEqual(next, old)
      continue
    }
    assert.equal(next.pkg, old.pkg)
    assert.notEqual(next.codeId, old.codeId)
    assert.deepEqual(next.services, old.services)
    if (role === 5) assert.deepEqual(next.headers, old.headers)
    else {
      const methods = [...Object.keys(old.headers), 'GeographyView.TileRegion']
      assert.deepEqual(Object.keys(next.headers).sort(), methods.sort())
      for (const key of methods)
        assert.equal(next.headers[key] !== old.headers[key], key.startsWith('GeographyView.'), key)
    }
  }
})

test('contract review binds the code, size, service order and both routes', () => {
  const builds = () => new Map(structuredClone(currentLock).entries())
  checkMetadata(builds())
  for (const corrupt of [
    (p) => (p.codeId = '0x' + '00'.repeat(32)),
    (p) => p.bytes++,
    (p) => (p.headers['Settlement.Money'] = '0x' + '00'.repeat(16)),
    (p) =>
      (p.headers['Settlement.Money'] = p.headers['Settlement.Money'].slice(0, -8) + 'ff000000'),
    (p) => delete p.headers['Settlement.Order'],
    (p) => {
      const entries = Object.entries(p.headers)
      const i = entries.findIndex(([name]) => name === 'Settlement.Money')
      entries.splice(i, 2, entries[i + 1], entries[i])
      p.headers = Object.fromEntries(entries)
    },
    (p) => (p.headers = Object.fromEntries(Object.entries(p.headers).reverse())),
  ]) {
    const changed = builds()
    corrupt(changed.get(4))
    assert.throws(() => checkMetadata(changed), /Reviewed Wasm/)
  }
})

test('ABI 32 changes only World survey and surface services', () => {
  const changed = new Map([
    ['WorldSurface', '6f330a5d2a860576'],
    ['Rounds', '089f23e9f386c3cb'],
  ])
  assert.equal(reviewed.length, previous.length)
  for (const [role, current] of reviewed.entries()) {
    const before = previous[role]
    if (role !== 4) {
      assert.deepEqual(current, before)
      continue
    }
    assert.equal(current.pkg, before.pkg)
    assert.deepEqual(current.services, before.services)
    assert.notEqual(current.codeId, before.codeId)
    const extra = Object.keys(current.headers).filter((k) => !before.headers[k])
    assert.deepEqual(extra, ['WorldSurface.Watershed', 'Rounds.Submit', 'Rounds.Witness'])
    assert.equal(current.headers['Rounds.Settle'], '0x474d0110089f23e9f386c3cb06000000')
    for (const [name, header] of Object.entries(before.headers)) {
      const service = changed.get(name.split('.')[0])
      assert.equal(
        current.headers[name],
        service ? header.slice(0, 10) + service + header.slice(26) : header,
        name,
      )
    }
  }
})

test('a lagging Land ledger accounts for undelivered generation exactly once', async () => {
  const { verifySupply } = await import('../scripts/contract-release.mjs')
  const rows = {
    'GeographyView.Generated': [41, 22],
    'Estate.Totals': [1, 0, 0, [8, 2]],
    'Estate.Supply': [[0, 8, 1, 1, 1, 1, 4], [1, 2, 0, 1, 0, 1, 0]],
  }
  const check = n => verifySupply((_, key, type, arg, at) => {
    assert.equal(at, 'same block')
    return rows[key]
  }, 'same block', n)
  assert.deepEqual((await check(2)).pending, [33, 20])
  await assert.rejects(check(1))
  rows['GeographyView.Generated'][1]++
  await assert.rejects(check(2))
  rows['GeographyView.Generated'] = [8, 2]
  rows['Estate.Supply'][0][4]++
  await assert.rejects(check(1))
})

test('ABI 45 solo genesis checks one to nine complete rings without terrain gates, delivery and generated totals at one block', async () => {
  const { surveySeeds } = await import('../scripts/survey.mjs')
  const zero = '0x' + '00'.repeat(32)
  const first = [5, 1, '0x' + '07'.repeat(32)]
  const last = [8, 1, '0x' + '08'.repeat(32)]
  const [, terrain] = surveySeeds(zero, 0, zero, first, last, zero)
  const { verifyOrigins, partitionCode } = await import('../scripts/contract-release.mjs')
  const { genesisSlots } = await import('../scripts/foundation-deploy.mjs')
  for (const sites of [[], [[1, 0]], [[0, 0], [0, 3]], [[0, 0], [524287, 0]]])
    assert.throws(() => genesisSlots(sites))
  for (let n = 1; n <= 9; n++) {
    const sites = Array.from({ length: n }, (_, i) => [i * 1024, 0 - i * 1024])
    const cells = 9 * n
    const page = Array.from({ length: 9 }, () => [0, 0, 8, 1, false])
    const rows = {
      'GeographyView.Territory': [256, 400000000, cells, sites],
      'Estate.Page': page,
      'Estate.Totals': [cells, 0, 0, [cells * 8, cells]],
      'GeographyView.Generated': [cells * 8, cells],
      'Estate.Supply': [[0, cells * 8, cells * 8, 0, 0, 0, 0], [1, cells, cells, 0, 0, 0, 0]],
      'Partitions.Manifest': [45, partitionCode, []],
      'Rounds.Inputs': [0, zero, first, last],
      'WorldActivity.Summary': [3, 5, 9, 1, 0, zero, 0, 0, terrain],
    }
    const read = async (_, key, type, args, at) => {
      assert.equal(at, 'activation')
      if (key === 'Estate.Page') {
        assert.equal(new Set(args.map(String)).size, 9)
        assert(sites.some(([x, y]) => args.every(([a, b]) => Math.max(Math.abs(a-x), Math.abs(b-y)) <= 1)))
      }
      return rows[key]
    }
    const check = () => verifyOrigins({ read, encode: (_, arg) => arg }, 'activation', sites)
    assert.deepEqual((await check()).stock, [cells * 8, cells])
    for (const [row, i] of [[page[8], 0], [page[0], 2], [rows['GeographyView.Generated'], 1]]) {
      row[i]++
      await assert.rejects(check())
      row[i]--
    }
    rows['GeographyView.Territory'][2]--
    await assert.rejects(check())
  }
})

test('ABI 44 isolates windows and reproduces Rust seed bytes without any signature', async () => {
  const { surveyTiming, surveySeeds, checkArchive } = await import('../scripts/survey.mjs')
  const { candidatePath, genesisPath } = await import('../scripts/contract-release.mjs')
  const hash = n => '0x' + n.toString(16).padStart(2, '0').repeat(32)
  assert.deepEqual(surveyTiming(), [4, 4, 8])
  for (const invalid of [[1,1,2], [0,2,2], [1,2,0], [1,2,3.4], [0xffffffff,2,1], [1,3]]) {
    assert.throws(() => surveyTiming(invalid))
  }
  const path = candidatePath([[0,0]], '1')
  assert.notEqual(path, candidatePath([[0,0]], '1', [7,2,3]))
  assert.notEqual(path, genesisPath([[0,0]], '1'))
  const first = [8,0,hash(7)], last = [10,0,hash(8)]
  const [draw, terrain] = surveySeeds(hash(1), 1, hash(0), first, last, hash(0))
  assert.equal(draw, '0x3f0c8ad52c8ae28fd1a5022f5e67e17c86196a539920074fd83416ebbc01273f')
  assert.equal(terrain, '0xbac9905d3e0e074078ec8950920971415a9101e3539e2ecdd53456535bc4cf0f')
  const activity = [[8,11,1], [], hash(0), 0, 0, terrain]
  const sample = [activity, [], hash(0), first, last]
  const journal = [7,11,1,[],[draw,0]]
  const audit = () => checkArchive([], hash(1), 1, journal, sample, [4,3,8])
  audit()
  first[0]++
  assert.throws(audit)
  first[0]--
  journal[1] = 19
  assert.throws(audit)
  journal[4] = null
  activity[5] = null
  sample[4] = null
  audit()
  journal[1]--
  assert.throws(audit)
})
