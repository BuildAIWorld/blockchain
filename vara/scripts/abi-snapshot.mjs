// Only the documentation check needs a DOC checkout. Cargo and SDK builds
// consume the reviewed local fixture, including when the two repos are split.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const docs = fileURLToPath(
  new URL('../../../docs/development/blockchain/vara/', import.meta.url),
)
export const lock = new URL('./abi.lock', import.meta.url)
const versions = [13, 14, 15, 16, 19, 20, 22, 23, 24, 25, 26]

export function snapshot(dir = docs) {
  const lines = []
  for (const version of versions) {
    const input = readFileSync(join(dir, 'vara-v' + version + '-abi.md'), 'utf8')
    let service
    const methods = new Set()
    for (const row of input.split(/\r?\n/)) {
      if (row.startsWith('## ')) service = row.match(/^## (\w+) · /)?.[1]
      if ((version === 13 || version === 15) && /^0x[\da-f]+$/.test(row)) {
        lines.push('v' + version + '\t' + row)
      }
      if (!row.startsWith('| `')) continue
      const match = row.match(/^\| `(\w+)` [^|]+\| `([^`]+)` \| `([^`]+)` \| `(0x[\da-f]{32})` \|$/)
      assert(service && match, 'Invalid ABI row v' + version + ': ' + row)
      const key = service + '.' + match[1]
      assert(!methods.has(key), 'Duplicate ' + key)
      methods.add(key)
      lines.push(['v' + version, service, ...match.slice(1)].join('\t'))
    }
    assert(methods.size, 'Missing ABI tables v' + version)
  }
  return lines.join('\n') + '\n'
}

export function checkDocs(dir = docs) {
  assert.equal(snapshot(dir), readFileSync(lock, 'utf8'), 'Documentation and ABI lock differ')
}

if (import.meta.main ?? process.argv[1] === import.meta.filename) {
  const [option, dir, ...extra] = process.argv.slice(2)
  assert(
    ['--check', '--print'].includes(option) && !extra.length,
    'Use --check or --print [snapshot directory]',
  )
  if (option === '--print') process.stdout.write(snapshot(dir))
  else checkDocs(dir)
}
