// Source digests independently reviewed against the GitHub vara-contracts-v38-solo Release.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { validateDeployment } from '../dist/publicDeployment.js'

const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
export const source = Object.freeze({
  release: 'vara-contracts-v38-solo',
  commit: '7b665135563e861cdb2183ae4a526b8f36440f4c',
  revision: 7,
  game: 'f6ad61318154d368df871e49b4322ec736e9e39d57a438ba56dcfcb5ed31e8de',
  manifest: 'f0ab010b8fb836a38b578f44719cc71c0a7bbc03c13ee812b065f5cb4e051a7c',
  evidence: '79dfdd543441d2b81eaf287f4c5bdbed98a7d970975ef5d3a02fb3f187797995',
})

export function reviewedDeployment() {
  const bytes = readFileSync(new URL('./game-dev-v38-solo.json', import.meta.url))
  assert.equal(sha(bytes), source.game, 'Unreviewed DEV record')
  assert.equal(
    sha(readFileSync(new URL('./foundation-contracts-v38.json', import.meta.url))),
    source.manifest,
  )
  const { pin } = validateDeployment(JSON.parse(bytes), 'game')
  assert.equal(pin.codes.length, 11)
  assert(pin.root.charter && pin.control && !pin.groups)
  assert.equal(pin.control.creator, pin.root.charter.founder)
  assert.notEqual(pin.control.creator, pin.root.project)
  assert.deepEqual(pin.root.charter.committee, Array(2).fill('0x' + '00'.repeat(32)))
  // Never copy unknown fields from deployment input into an npm artifact.
  const { network, block, abi, deployment, codes, birth } = pin
  const { address, code, origin, project } = pin.root
  const published = {
    network,
    block,
    abi,
    deployment,
    root: {
      address,
      code,
      origin,
      project,
      charter: {
        founder: pin.root.charter.founder,
        committee: pin.root.charter.committee,
        bond: pin.root.charter.bond,
      },
    },
    control: {
      pure: pin.control.pure,
      creator: pin.control.creator,
      block: pin.control.block,
      index: pin.control.index,
    },
    manifest: pin.manifest,
    workshopCode: pin.workshopCode,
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
  assert.equal(ref.signer, pin.root.charter.founder)
  assert.deepEqual(ref.control, pin.control)
  assert.deepEqual(ref.officers.map((row) => row[0]), [ref.signer, ref.signer])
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
    row.peers.slice(0, 11),
    ref.uploads.map((item) => item.address),
  )
  assert.equal(row.abiHash, ref.abiHash)
  console.log(source.release, source.game, 'verified')
}
