// Metadata is emitted in service order by contracts/shared/headers.rs. Selectors alone
// do not identify the numeric reply route. Pin both at build time.
import assert from 'node:assert/strict'
import reviewed from './foundation-contracts-v32.json' with { type: 'json' }
import { buildPrograms } from './foundation-build.mjs'

export function metadata(builds) {
  const programs = []
  for (const [i, { pkg, headers, codeId, bytes }] of builds) {
    assert.equal(i, programs.length)
    const services = [...new Set(Object.keys(headers).map((k) => k.split('.')[0]))]
    assert.equal(services[0], 'Program', 'Reviewed Wasm service order changed')
    programs.push({ pkg, codeId, bytes, services, headers })
  }
  assert.equal(programs.length, 11)
  return programs
}
export function checkMetadata(builds, lock = reviewed) {
  const actual = metadata(builds)
  assert.deepEqual(actual, lock, 'Reviewed Wasm, route or ABI changed')
  // The world commitment hashes ordered header entries, including method order.
  for (const [role, program] of actual.entries())
    assert.deepEqual(
      Object.keys(program.headers),
      Object.keys(lock[role].headers),
      'Reviewed Wasm method order changed',
    )
}
if (import.meta.main) {
  const args = process.argv.slice(2)
  assert(args.length === 0 || (args.length === 1 && args[0] === '--candidate'))
  const builds = buildPrograms()
  if (args.length) console.log(JSON.stringify(metadata(builds), null, 2))
  else {
    const { default: activity } = await import('./foundation-contracts-v33.json', {
      with: { type: 'json' },
    })
    const { default: numbered } = await import('./foundation-contracts-v34.json', {
      with: { type: 'json' },
    })
    const { default: compact } = await import('./foundation-contracts-v35.json', {
      with: { type: 'json' },
    })
    const { default: tiles } = await import('./foundation-contracts-v36.json', {
      with: { type: 'json' },
    })
    const { default: current } = await import('./foundation-contracts-v37.json', {
      with: { type: 'json' },
    })
    const { default: allTerrain } = await import('./foundation-contracts-v38.json', {
      with: { type: 'json' },
    })
    const { default: partitioned } = await import('./foundation-contracts-v39.json', {
      with: { type: 'json' },
    })
    const { default: coordinates } = await import('./foundation-contracts-v40.json', {
      with: { type: 'json' },
    })
    const { default: genesis } = await import('./foundation-contracts-v41.json', {
      with: { type: 'json' },
    })
    const { default: domains } = await import('./foundation-contracts-v42.json', {
      with: { type: 'json' },
    })
    const { default: sharded } = await import('./foundation-contracts-v42-shards.json', {
      with: { type: 'json' },
    })
    const { default: history } = await import('./foundation-contracts-v42-history.json', {
      with: { type: 'json' },
    })
    const { default: ledger } = await import('./foundation-contracts-v42-ledger.json', {
      with: { type: 'json' },
    })
    const { default: positions } = await import('./foundation-contracts-v42-positions.json', {
      with: { type: 'json' },
    })
    const { default: autonomous } = await import('./foundation-contracts-v43.json', {
      with: { type: 'json' },
    })
    checkMetadata(builds, autonomous)
    checkAutonomous(positions, autonomous)
    for (const [role, old] of ledger.entries()) {
      const next = positions[role]
      if (![3,4,5].includes(role)) {
        assert.deepEqual(next, old)
        continue
      }
      assert.notEqual(next.codeId, old.codeId)
      assert.equal(next.pkg, old.pkg)
      assert.deepEqual(next.services, role === 4 ? [...old.services, 'Positions'] : old.services)
      const methods = new Set(Object.keys(old.headers))
      if (role === 4)
        for (const method of ['Flush','Pending','Route']) methods.add('Positions.' + method)
      assert.deepEqual(new Set(Object.keys(next.headers)), methods)
      for (const key of Object.keys(old.headers)) assert.equal(next.headers[key],old.headers[key])
    }
    for (const [role, old] of history.entries()) {
      const next = ledger[role]
      if (![0,3,4,5,9].includes(role)) {
        assert.deepEqual(next, old)
        continue
      }
      assert.notEqual(next.codeId, old.codeId)
      assert.equal(next.pkg, old.pkg)
      assert.deepEqual(next.services, role === 4 ? [...old.services, 'WorldRecords'] : old.services)
      const methods = new Set(Object.keys(old.headers))
      if (role === 4)
        for (const method of ['Compact','Lookup','Pending','Route']) methods.add('WorldRecords.' + method)
      assert.deepEqual(new Set(Object.keys(next.headers)), methods)
      for (const key of Object.keys(old.headers))
        assert.equal(next.headers[key] !== old.headers[key], /^(WorldMobility|Trade)\./.test(key), key)
    }
    for (const [role, old] of sharded.entries()) {
      const next = history[role]
      // Resident still uses the same Log implementation through the new
      // generic activity journal. Its service order, size and headers are pinned.
      if (role === 3) {
        assert.notEqual(next.codeId, old.codeId)
        assert.deepEqual(next, { ...old, codeId: next.codeId })
        continue
      }
      if (role !== 4 && role !== 5) {
        assert.deepEqual(next, old)
        continue
      }
      assert.notEqual(next.codeId, old.codeId)
      assert.deepEqual(next.services, role === 5 ? [...old.services, 'Records'] : old.services)
      const methods = new Set(Object.keys(old.headers))
      if (role === 5)
        for (const method of ['Compact','Lookup','Pending','Route']) methods.add('Records.' + method)
      assert.deepEqual(new Set(Object.keys(next.headers)), methods)
      for (const key of Object.keys(old.headers)) assert.equal(next.headers[key], old.headers[key])
    }
    for (const [role, old] of domains.entries()) {
      const next = sharded[role]
      if (role !== 4 && role !== 5) {
        assert.deepEqual(next, old)
        continue
      }
      assert.notEqual(next.codeId, old.codeId)
      assert.deepEqual(next.services, role === 5 ? [...old.services, 'Ledger'] : old.services)
      const methods = new Set(Object.keys(old.headers))
      if (role === 5) for (const method of ['Backlog','Flush','Route']) methods.add('Ledger.' + method)
      assert.deepEqual(new Set(Object.keys(next.headers)), methods)
      for (const key of methods)
        assert.equal(next.headers[key] !== old.headers[key], /^(Estate|Ledger)\./.test(key), key)
    }
    for (const [role, old] of genesis.entries()) {
      const next = domains[role]
      if (role !== 4 && role !== 5) {
        assert.deepEqual(next, old)
        continue
      }
      assert.equal(next.pkg, old.pkg)
      assert.notEqual(next.codeId, old.codeId)
      assert.deepEqual(next.services, old.services)
      const methods = new Set(Object.keys(old.headers))
      methods.add(role === 4 ? 'Distribution.Facts' : 'Estate.Overlay')
      assert.deepEqual(new Set(Object.keys(next.headers)), methods)
      for (const key of methods) {
        const changed = /^(Distribution|Estate|Delivery)\./.test(key)
        assert.equal(next.headers[key] !== old.headers[key], changed, key)
      }
    }
    for (const [role, old] of coordinates.entries()) {
      const next = genesis[role]
      assert.equal(next.pkg, old.pkg)
      assert.notEqual(old.codeId, next.codeId)
      assert.deepEqual(next.services, old.services)
      const methods = new Set(Object.keys(old.headers))
      if (role === 4) {
        methods.delete('GeographyView.Page')
        methods.add('WorldAtlas.Begin')
      }
      assert.deepEqual(new Set(Object.keys(next.headers)), methods)
      for (const key of methods) {
        const changed =
          (role === 0 && key.startsWith('Directory.')) ||
          (role === 4 && /^(WorldAtlas|GeographyView)\./.test(key))
        assert.equal(next.headers[key] !== old.headers[key], changed, key)
      }
    }
    // Service order and entry numbers survive. Only coordinate-bearing services
    // have a new interface id. Governance and Workshop embed changed peer headers.
    const changes = [
      [], ['WorldSky', 'WorldClimate'], [],
      ['Residents', 'ResidentIdentity', 'Birth', 'Settlement'],
      ['WorldGrid', 'Partitions', 'GeographyView', 'Neighborhood', 'WorldMobility',
        'WorldExploration', 'Rounds', 'Settlement', 'Distribution'],
      ['Delivery', 'Estate', 'Operations', 'Settlement'], ['Conversation'], [], [], [], [],
    ]
    for (const [i, old] of partitioned.entries()) {
      const next = coordinates[i]
      assert.equal(next.pkg, old.pkg)
      assert.deepEqual(next.services, old.services)
      assert.deepEqual(Object.keys(next.headers), Object.keys(old.headers))
      assert.equal(next.codeId !== old.codeId, changes[i].length > 0 || [7, 9].includes(i))
      for (const [name, header] of Object.entries(old.headers)) {
        assert.equal(next.headers[name].slice(-8), header.slice(-8), name)
        assert.equal(next.headers[name] !== header, changes[i].includes(name.split('.')[0]), name)
      }
    }
    for (const [role, program] of allTerrain.entries()) {
      if (role !== 4 && role !== 5) assert.deepEqual(partitioned[role], program)
    }
    assert.equal(partitioned[4].services[3], 'Partitions')
    assert(partitioned[5].headers['Delivery.Allocation'])
    checkAllTerrain(current, allTerrain)
    checkGrid2(tiles, current)
    checkTiles(compact, tiles)
    checkAdditions(activity)
    checkNumbers(activity, numbered)
    checkCompactWorld(numbered, compact)
  }
}

export function checkTiles(compact, tiles) {
  const world = compact[4]
  assert.equal(world.services.at(-1), 'WorldPlotNumbers')
  assert.deepEqual(Object.keys(world.headers).slice(-2), [
    'WorldPlotNumbers.Number', 'WorldPlotNumbers.Position',
  ])
  checkWorld(compact, tiles, [...world.services.slice(0, -1), 'WorldTiles'], {
    ...Object.fromEntries(Object.entries(world.headers).slice(0, -2)),
    'WorldTiles.Cells': '0x474d0110a5206ee9a257887000000000',
  })
}

function checkWorld(previous, current, services, headers) {
  const next = current[4]
  assert.notEqual(next.codeId, previous[4].codeId)
  const expected = previous.slice()
  expected[4] = { ...previous[4], bytes: next.bytes, codeId: next.codeId, services, headers }
  assert.deepEqual(current, expected)
  assert.deepEqual(Object.keys(next.headers), Object.keys(headers))
}

export function checkNumbers(activity, numbered) {
  checkWorld(activity, numbered, [...activity[4].services, 'WorldPlotNumbers'], {
    ...activity[4].headers,
    'WorldPlotNumbers.Number': '0x474d01105a25c7ac947b03dc00000000',
    'WorldPlotNumbers.Position': '0x474d01105a25c7ac947b03dc01000000',
  })
}

// Removing the two unused return fields changes the entire Sails service IDs.
export function checkCompactWorld(numbered, compact) {
  checkWorld(numbered, compact, numbered[4].services, {
    ...numbered[4].headers,
    'WorldAtlas.Chunk': '0x474d0110903a72bbc18b392000000000',
    'WorldAtlas.ClosedRound': '0x474d0110903a72bbc18b392001000000',
    'WorldAtlas.Origin': '0x474d0110903a72bbc18b392002000000',
    'GeographyView.Page': '0x474d0110da96a14cc90802d000000000',
    'GeographyView.Territory': '0x474d0110da96a14cc90802d001000000',
    'GeographyView.Unallocated': '0x474d0110da96a14cc90802d002000000',
  })
}

// Existing clients and the verifier pin these exact request headers and reply slots.
export function checkAdditions(lock) {
  assert.equal(lock.length, reviewed.length)
  for (const [role, old] of reviewed.entries()) {
    const next = lock[role]
    const added =
      role === 4
        ? ['WorldActivity.Entries', 'WorldActivity.Record', 'WorldActivity.Summary']
        : [3, 5].includes(role)
          ? ['ActivityLog.Count', 'ActivityLog.Page']
          : []
    if (!added.length) assert.deepEqual(next, old)
    assert.deepEqual(Object.keys(next.headers), [...Object.keys(old.headers), ...added])
    for (const [name, header] of Object.entries(old.headers))
      assert.equal(next.headers[name], header, name)
    assert.deepEqual(next.services, [
      ...old.services,
      ...(added.length ? [added[0].split('.')[0]] : []),
    ])
  }
}

export function checkGrid2(previous, current) {
  const expected = structuredClone(previous)
  for (const role of [1, 4]) {
    const { codeId, bytes } = current[role]
    assert.notEqual(codeId, previous[role].codeId)
    Object.assign(expected[role], { codeId, bytes })
  }
  const w = expected[4]
  assert.equal(w.services.pop(), 'WorldTiles')
  assert.equal(w.services[3], 'WorldSurface')
  w.services[3] = 'WorldTiles'
  let index = 0
  const entries = []
  for (const [name, header] of Object.entries(w.headers)) {
    if (name === 'WorldSurface.Habitat') entries.push(['WorldTiles.Cells', w.headers['WorldTiles.Cells']])
    if (name.startsWith('WorldSurface.') || name === 'WorldTiles.Cells' || name === 'Rounds.Evidence') continue
    entries.push([name, name.startsWith('Rounds.')
      ? '0x474d01107771021edb4766780' + index++ + '000000' : header])
  }
  assert.equal(entries.length, 56)
  w.headers = Object.fromEntries(entries)
  assert.deepEqual(current, expected)
  assert.deepEqual(Object.keys(current[4].headers), Object.keys(w.headers))
}

// World page and tile replies and the Land delivery tuple lose the sale flag.
export function checkAllTerrain(previous, current) {
  const expected = structuredClone(previous)
  for (const role of [4, 5]) {
    assert.notEqual(current[role].codeId, previous[role].codeId)
    expected[role].codeId = current[role].codeId
    expected[role].bytes = current[role].bytes
  }
  expected[4].headers['WorldTiles.Cells'] = '0x474d01109b97fc27d69ed95700000000'
  expected[4].headers['GeographyView.Page'] = '0x474d0110daa45e8967e2534000000000'
  expected[4].headers['GeographyView.Territory'] = '0x474d0110daa45e8967e2534001000000'
  expected[4].headers['GeographyView.Unallocated'] = '0x474d0110daa45e8967e2534002000000'
  expected[5].headers['Delivery.Accept'] = '0x474d0110c5e4c0e6ce8f5ed500000000'
  expected[5].headers['Delivery.Receipt'] = '0x474d0110c5e4c0e6ce8f5ed501000000'
  assert.deepEqual(current, expected)
}

// All eleven constructors bind the new Spec. Service positions are stable.
export function checkAutonomous(previous, current) {
  assert.equal(current.length, 11)
  const changed = new Set(['Directory', 'Settlement', 'Rounds', 'Governance'])
  for (const [i, old] of previous.entries()) {
    const next = current[i]
    assert.equal(next.pkg, old.pkg)
    assert.deepEqual(next.services, old.services)
    assert.notEqual(next.codeId, old.codeId)
    const keys = Object.keys(old.headers).filter(k => k !== 'Rounds.Witness' && k !== 'Rounds.Submit')
    assert.deepEqual(Object.keys(next.headers), keys)
    for (const key of keys) {
      assert.equal(next.headers[key].slice(-8), old.headers[key].slice(-8), key)
      assert.equal(next.headers[key] !== old.headers[key], changed.has(key.split('.')[0]), key)
    }
  }
}
