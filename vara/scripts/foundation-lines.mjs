// Physical source lines for the default build, including comments and blanks.
// This recognizes the repository's rustfmt layout, not arbitrary Rust.
import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, relative, resolve } from 'node:path'
import { programs, buildPrograms } from './foundation-build.mjs'
import { checkMetadata } from './foundation-abi.mjs'

const read = (path) => readFileSync(path, 'utf8')
const lines = (text) => (text ? text.replace(/\n$/, '').split(/\r?\n/) : [])

function endOfItem(rows, index) {
  const indent = rows[index].match(/^ */)[0]
  while (rows[++index]?.trimStart().startsWith('#[')) {}
  const first = rows[index]?.trim()
  assert(first, 'Missing conditional item')
  if (first.endsWith('{')) {
    const end = rows.indexOf(indent + '}', index + 1)
    assert(end > index, 'Unrecognized block: ' + first)
    return end
  }
  if (first.startsWith('let ')) {
    while (index < rows.length && !rows[index].endsWith(';')) index++
    assert(index < rows.length)
    return index
  }
  assert(/[;,]$/.test(first), 'Unrecognized declaration: ' + first)
  return index
}

export function splitSource(text) {
  const rows = lines(text)
  let tests = 0,
    probe = 0
  const active = []
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i].trim()
    if ((row !== '#[test]' && !row.startsWith('#[cfg(')) || row.startsWith('#[cfg(not(feature')) {
      active.push(rows[i])
      continue
    }
    const test = row === '#[test]' || /^#\[cfg\((?:(?:any|all)\()?test\b/.test(row)
    assert(
      test ||
        /^#\[cfg\((?:all\()?feature *= *"(metering|colocated|rehearsal|district-index)"/.test(row),
      row,
    )
    const end = endOfItem(rows, i)
    if (test) tests += end - i + 1
    else probe += end - i + 1
    i = end
  }
  return { production: active.length, tests, probe, active }
}

function inventory(entry) {
  const files = new Map()
  function visit(file) {
    if (files.has(file)) return
    assert(!file.startsWith('..') && file.endsWith('.rs'))
    const { active, ...counts } = splitSource(read(resolve('contracts', file)))
    files.set(file, counts)
    for (const [i, row] of active.entries()) {
      const mod = row.match(/^(?:pub )?mod (\w+);$/)
      const include = row.match(/^include!\("([^"]+)"\);$/)
      if (!mod && !include) continue
      const path = active[i - 1]?.match(/^#\[path = "([^"]+)"\]$/)
      const target = include?.[1] ?? path?.[1] ?? mod[1] + '.rs'
      visit(relative('contracts', resolve('contracts', dirname(file), target)))
    }
  }
  visit(entry)
  return files
}

export function report(builds) {
  const shared = {}
  const rows = []
  const details = {}
  for (const [role, [pkg, file]] of programs.entries()) {
    const base = 'contracts/target/wasm32v1-none/release/' + (role ? 'world_' + file : file)
    const files = inventory(pkg + '/src/' + (role ? 'lib' : 'entry') + '.rs')
    const deps = read(base + '.d')
      .split('\n')[0]
      .split(': ')[1]
      .replaceAll('\\ ', '\0')
      .split(' ')
      .map((p) => relative('contracts', p.replaceAll('\0', ' ')))
    for (const path of files.keys()) assert(deps.includes(path), path)
    // Cargo includes the package library as a build dependency of its example.
    // Only the example's own module tree is the deployed Registry.
    const extra = deps.filter((p) => !files.has(p))
    if (role) assert.deepEqual(extra, [])
    const separateTests = {}
    const excluded = {}
    for (const name of readdirSync('contracts/' + pkg + '/src', { recursive: true })) {
      const path = pkg + '/src/' + name
      if (!name.endsWith('.rs') || files.has(path)) continue
      const outside = role && /(^|[\/_])tests\.rs$/.test(name) ? separateTests : excluded
      outside[path] = lines(read('contracts/' + path)).length
    }
    let own = 0,
      common = 0,
      tests = Object.values(separateTests).reduce((a, b) => a + b, 0),
      probe = 0,
      max = 0,
      largest = ''
    for (const [path, counts] of files) {
      details[path] = counts
      if (path.includes('/')) {
        own += counts.production
        tests += counts.tests
        probe += counts.probe
      } else {
        common += counts.production
        ;(shared[path] ??= []).push(pkg)
      }
      if (counts.production > max) {
        max = counts.production
        largest = path
      }
    }
    rows.push({
      pkg,
      own,
      common,
      total: own + common,
      tests,
      probe,
      max,
      largest,
      review: own + common > 2000 || max > 400,
      cargoBytes: statSync(base + '.wasm').size,
      bytes: builds.get(role).bytes,
      codeId: builds.get(role).codeId,
      separateTests,
      excluded,
      extra,
    })
  }
  const dependencies = Object.keys(shared)
  const sum = (keys, f) => keys.reduce((n, k) => n + f(k), 0)
  return {
    own: sum(rows, (r) => r.own),
    sharedUnique: sum(dependencies, (k) => details[k].production),
    sharedAcrossBuilds: sum(rows, (r) => r.common),
    sharedTests: sum(dependencies, (k) => details[k].tests),
    sharedProbe: sum(dependencies, (k) => details[k].probe),
    rows,
    shared,
    details,
    generatedHeaderLines: lines(read('sdk/foundationHeaders.ts')).length,
  }
}
if (import.meta.main) {
  const builds = buildPrograms()
  checkMetadata(builds)
  console.log(JSON.stringify(report(builds), null, 2))
}
