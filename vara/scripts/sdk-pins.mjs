// Source digests independently reviewed against the GitHub vara-contracts-v43-solo Release.
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { blake2AsHex } from '@polkadot/util-crypto'
import { validateDeployment } from '../dist/publicDeployment.js'

const sha = (bytes) => createHash('sha256').update(bytes).digest('hex')
export const source = Object.freeze({
  release: 'vara-contracts-v43-solo',
  commit: '5d0af722547300009da1d6e743596d8b40e177de',
  revision: 9,
  game: '5b3c5222c165787d1bcb06810e00725501e352524f5b0258661637425949699a',
  manifest: 'a862eac4a17b45235498cbadbf056053c3355dc969b68b86b07732b444140882',
  evidence: '10ccbf969f9b1275b6587760bd659dab2865917c93fdbeb0e7d3315e916603e6',
})

export function reviewedDeployment() {
  const bytes = readFileSync(new URL('./game-dev-v43-solo.json', import.meta.url))
  assert.equal(sha(bytes), source.game, 'Unreviewed DEV record')
  assert.equal(
    sha(readFileSync(new URL('./foundation-contracts-v43.json', import.meta.url))),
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
    survey: pin.survey,
    centers: pin.centers,
    partitionCode: pin.partitionCode,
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

export function requireSolo(args) {
  assert.deepEqual(args, ['--solo'], 'Expected --solo for the published ABI 42 world')
}

// A verified flag alone does not bind a private journal to the published world.
export function reviewedJournal(row) {
  return bindJournal(row, reviewedDeployment())
}

// Historical relay only. Never follow the current SDK target.
export function legacyJournal(row) {
  const bytes = readFileSync(new URL('./game-dev-v42-solo.json', import.meta.url))
  assert.equal(sha(bytes), 'c621c57a83693a51e1579199bf7e1b8b071d9de10fd4f990773b3afee855cd60')
  return bindJournal(row, JSON.parse(bytes))
}

function bindJournal(row, pin) {
  assert.equal(row.verified, true)
  assert.equal(row.first, pin.block)
  assert.deepEqual(row.pin, pin)
  const peers = pin.codes.map((code) =>
    blake2AsHex(
      Buffer.concat([
        Buffer.from('program_from_user'),
        Buffer.from(code.slice(2) + pin.root.origin.slice(2), 'hex'),
      ]),
    ),
  )
  assert.deepEqual(row.peers, peers)
  return { pin, peers }
}

if (import.meta.main) {
  assert.equal(process.argv.length, 4, 'Expected the Release evidence and verified game journal')
  const evidence = readFileSync(process.argv[2])
  assert.equal(sha(evidence), source.evidence)
  const ref = JSON.parse(evidence).game
  const row = JSON.parse(readFileSync(process.argv[3]))
  const { pin, peers } = reviewedJournal(row)
  assert.deepEqual(pin.survey, ref.survey)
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
    peers,
    ref.uploads.map((item) => item.address),
  )
  assert.equal(row.abiHash, ref.abiHash)
  console.log(source.release, source.game, 'verified')
}
