// Recovery for a missed scheduled execution. Expiration only returns funds, never draws new winners.
import { u8aToHex } from '@polkadot/util'
import { onDev, submit } from './chain.mjs'
import { landProgram } from '../dist/deployment.js'
import { landHeaders } from '../dist/landHeaders.js'
import { ids, query } from '../dist/registry.js'
import { snapshotType, configType } from '../dist/land.js'

const index = ids.indexOf(process.argv[2])
const wanted = Number(process.argv[3])
if (index < 0 || !Number.isSafeInteger(wanted) || wanted < 1)
  throw Error('Expected a country and round number')
await onDev(async ({ api, ws, alice }) => {
  const owner = u8aToHex(alice.publicKey)
  const registry = { api, ws, owner, program: landProgram }
  const head = async () => (await api.rpc.chain.getFinalizedHead()).toHex()
  const snapshot = async () =>
    query(registry, landHeaders.Snapshot + '0' + index + owner.slice(2), await head(), snapshotType)
  const config = await query(registry, landHeaders.Config, await head(), configType)
  const state = await snapshot()
  if (state[0] !== wanted || !state[1] || state[7] < state[1] + config[5])
    throw Error('No expired round at this height')
  const payload =
    landHeaders.Expire + u8aToHex(api.createType('(u8,u32)', [index, wanted]).toU8a()).slice(2)
  await submit(api.tx.gear.sendMessage(landProgram, payload, 22_000_000_000, 0, true), alice)
  if ((await snapshot())[0] === wanted) throw Error('Expiration unconfirmed')
  console.log('Closed round', wanted)
})
