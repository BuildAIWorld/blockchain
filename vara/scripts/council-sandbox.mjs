// Disposable local rehearsal only. Never replace the game's deployment files.
import assert from 'node:assert/strict'
import { existsSync, mkdtempDisposableSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import { statePath } from './project-control.mjs'
import { withProjectNode } from './project-node.mjs'
import { browserBundles } from './foundation-browser.mjs'
import { buildPrograms } from './foundation-build.mjs'
import { checkMetadata } from './foundation-abi.mjs'
import { councilSession } from './foundation-session.mjs'
import { isolatedWorld } from './foundation-dev.mjs'

assert.equal(process.env.VARA_NETWORK ?? 'dev', 'dev')
const check = process.argv[2] === '--check'
assert.deepEqual(process.argv.slice(2), check ? ['--check'] : [])
const programs = buildPrograms()
checkMetadata(programs)
async function run(ctx) {
  const { client, pin } = await isolatedWorld(ctx, programs)
  if (check) {
    const { council, verifyTreasury, decide, verifyRules } = await councilSession(ctx, client, pin)
    const snapshot = await council.snapshot()
    const samples = {
      H256: pin.root.charter.founder,
      bool: 'false',
      route: 'WENS',
      plots: '0,1',
      'Option<u32>': '',
    }
    const queries = council.catalog.filter((row) => row.kind === 'read')
    for (const row of queries) {
      const values = Object.fromEntries(row.fields.map((f) => [f.name, samples[f.type] ?? '1']))
      await council.inspect(snapshot.hash, row.id, values)
    }
    console.log('Validated public queries:', queries.length)
    await verifyTreasury()
    await decide('grant', 1)
    await verifyRules()
    return
  }
  const directory = mkdtempDisposableSync(join(tmpdir(), 'maw-council-'))
  try {
    const { address: registry, origin: world } = pin.root
    const save = (name, data) => writeFileSync(join(directory.path, name), JSON.stringify(data))
    save('foundation.world.json', { registry, world, first: pin.block, rehearsal: true })
    save('foundation.council.json', [pin])
    await browserBundles(directory.path)
    console.log(
      'Council rehearsal · run from Council:',
      `MAW_FOUNDATION_SDK_DIR="${directory.path}" npm run build:council && npm run preview:council`,
    )
    await once(process, 'SIGINT')
  } finally {
    directory.remove()
  }
}

await withProjectNode(async (ctx) => {
  const file = await statePath(ctx.api, 'test')
  assert(!existsSync(file))
  try {
    await run(ctx)
  } finally {
    rmSync(file, { force: true })
  }
}, 19946)
