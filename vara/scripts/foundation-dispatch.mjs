// Isolated ten-program game with the ordinary code IDs and authorization path.
import { u8aToHex } from '@polkadot/util'
import { buildPrograms } from './foundation-build.mjs'
import { checkMetadata } from './foundation-abi.mjs'
import { deploy } from './foundation-deploy.mjs'
import { game } from './foundation-game.mjs'
import { readPages } from './foundation-pages.mjs'
import { record } from './measure.mjs'
import { withProjectNode } from './project-node.mjs'

const programs = buildPrograms()
checkMetadata(programs)
const run = async (ctx) => {
  const { api, alice, operator, solara } = ctx
  const id = (pair) => u8aToHex(pair.publicKey)
  const session = await deploy(ctx, programs, {
    charter: [id(alice), [id(operator), id(solara)]],
  })
  const actors = [...programs].map(([role, { pkg, codeId }]) => ({
    pkg,
    codeId,
    address: session.address(role),
  }))
  const capture = async (hash, action) => {
    const snapshot = await readPages(api, hash, actors)
    record({ kind: 'pages', action, ...snapshot })
  }
  await capture(await session.at(), 'ready')
  const execute = session.costs.execute
  session.costs.execute = (tx, pair, action, details) =>
    execute(tx, pair, action, details, { verify: ({ hash }) => capture(hash, action) })
  session.captureRound = async (blocks) => {
    for (const { hash } of blocks) await capture(hash, 'round')
  }
  await game(ctx, session)
}
await withProjectNode(run, 0, (data) => process.stderr.write(data))
