// Export only public build inputs. Never distribute deployment journals.
import { readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { validateDeployment } from '../dist/publicDeployment.js'

const [evidence, game, council] = process.argv.slice(2)
const baseline = JSON.parse(readFileSync(evidence))
for (const [target, file] of Object.entries({ game, council })) {
  const row = JSON.parse(readFileSync(file))
  assert.equal(row.verified, true)
  const { pin } = validateDeployment(row.pin, target)
  const ref = baseline[target]
  assert.equal(pin.network, ref.network)
  assert.equal(pin.block, ref.first)
  assert.equal(pin.root.origin, ref.world)
  assert.equal(pin.root.address, ref.uploads[0].address)
  assert.equal(pin.birth, ref.uploads[3].address)
  assert.deepEqual(
    pin.codes,
    ref.uploads.map((item) => item.codeId),
  )
  assert.equal(!!pin.root.charter, target === 'council')
  const content = JSON.stringify(pin, null, 2) + '\n'
  const output = '.local/' + target + '-dev-v' + pin.abi + '.json'
  writeFileSync(output, content)
  console.log(createHash('sha256').update(content).digest('hex'), output)
}
