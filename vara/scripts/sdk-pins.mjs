// Source digests independently reviewed against the GitHub vara-contracts-v29 Release.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { validateDeployment } from '../dist/publicDeployment.js'

const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
export const source = Object.freeze({
  release: 'vara-contracts-v29',
  commit: '2ecb2e8c863f79b787175741fd4205cfb667e111',
  revision: 1,
  game: 'e478cd3d9030de1440e88d81efa24b7f78749f52e9eb81edfd67bc056a63ec63',
  manifest: '1169d8b7aa4ae6895abb31a96c2c8e3fdc3eee54c41bd2d8da99e93234639fff',
  evidence: 'db31e8366d0216ce1f7ca4767c91c972e2dbf5f528b1ff15371f3ea0f0a7a7ed',
})

export function reviewedDeployment() {
  const bytes = readFileSync(new URL('./game-dev-v29.json', import.meta.url))
  assert.equal(sha(bytes), source.game, 'Unreviewed DEV record')
  assert.equal(
    sha(readFileSync(new URL('./foundation-contracts.json', import.meta.url))),
    source.manifest,
  )
  const { pin } = validateDeployment(JSON.parse(bytes), 'game')
  assert.equal(pin.codes.length, 7)
  assert(!pin.root.charter)
  // Never copy unknown fields from deployment input into an npm artifact.
  const { network, block, abi, deployment, codes, birth } = pin
  const { address, code, origin, project } = pin.root
  const published = {
    network,
    block,
    abi,
    deployment,
    root: { address, code, origin, project },
    codes,
    birth,
  }
  assert.deepEqual(published, pin)
  return published
}

if (import.meta.main) {
  assert.equal(process.argv.length, 4, 'Expected the Release evidence and verified game journal')
  const evidence = readFileSync(process.argv[2])
  assert.equal(sha(evidence), source.evidence)
  const ref = JSON.parse(evidence).game
  const row = JSON.parse(readFileSync(process.argv[3]))
  const pin = reviewedDeployment()
  assert.equal(row.verified, true)
  assert.deepEqual(row.pin, pin)
  assert.equal(pin.network, ref.network)
  assert.equal(pin.block, ref.first)
  assert.equal(pin.root.origin, ref.world)
  assert.equal(pin.root.address, ref.uploads[0].address)
  assert.equal(pin.birth, ref.uploads[3].address)
  assert.deepEqual(
    pin.codes,
    ref.uploads.map((item) => item.codeId),
  )
  assert.deepEqual(
    row.peers.slice(0, 7),
    ref.uploads.map((item) => item.address),
  )
  assert.equal(row.abiHash, ref.abiHash)
  console.log(source.release, source.game, 'verified')
}
