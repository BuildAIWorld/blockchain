// Dry-run the real instrumenter for all three builds. File size by itself
// cannot predict whether this Gear runtime will accept a program.
import { readFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { u8aToHex } from '@polkadot/util'
import { blake2AsHex } from '@polkadot/util-crypto'
import { onDev } from './chain.mjs'
import { genesisHeaders as ledger } from '../dist/genesisHeaders.js'
import { worldRegistryHeaders as root } from '../dist/worldRegistryHeaders.js'

function artifact(name, profile, file) {
  const base = ['birth', 'genesis', 'world-registry-v26'].includes(name) ? 'contracts/legacy/' : 'contracts/'
  const target = process.env.CARGO_TARGET_DIR || base + name + '/target'
  return readFileSync(target + '/wasm32v1-none/' + profile + '/' + file)
}

await onDev(async ({ api, ws, alice }) => {
  const owner = u8aToHex(alice.publicKey)
  const birth = artifact('birth', 'release', 'world_birth.wasm')
  // Placeholder addresses for a constructor-only simulation. No program
  // is uploaded and none of these addresses is granted authority.
  for (const profile of ['release', 'rehearsal', 'workshop']) {
    const code = artifact('genesis', profile, 'world_genesis.opt.wasm')
    const id = blake2AsHex(code)
    const init =
      ledger.New +
      [
        owner,
        blake2AsHex('birth'),
        api.genesisHash.toHex(),
        id,
        blake2AsHex(birth),
        '0x' + '00'.repeat(64),
        blake2AsHex('registry'),
        root.AttestLedger,
      ]
        .map((value) => value.slice(2))
        .join('')
    const { min_limit: gas } = await ws.send('gear_calculateGasForUpload', [
      owner,
      u8aToHex(code),
      init,
      0,
      true,
    ])
    assert(gas > 0 && gas <= 50_000_000_000, profile + ' exceeds the deployment gas limit')
    console.log(profile, id, code.length, 'bytes, constructor gas', gas)
  }
})
