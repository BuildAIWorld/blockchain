import { partitionCode, validSurvey, validSites } from './foundationWire.js'
import { blake2AsHex } from '@polkadot/util-crypto'
import { hexToU8a, stringToU8a, u8aConcat } from '@polkadot/util'
import type { CouncilPin } from './councilTypes.js'
import { VARA_LOCAL } from './config.js'
import { mapAbi } from './foundationTiles.js'
import { deployedCode } from './foundationHeaders.js'

const digest = (v: unknown) =>
  typeof v === 'string' && /^0x[0-9a-f]{64}$/.test(v) && BigInt(v) !== 0n

// Called by the build with the pinned, integrity-checked release configuration.
export function validateDeployment(input: unknown, target: 'game' | 'council') {
  const pin = structuredClone(input) as CouncilPin
  if (
    (target !== 'game' && target !== 'council') ||
    !pin?.root ||
    pin.network !== VARA_LOCAL ||
    pin.abi !== mapAbi ||
    pin.partitionCode !== partitionCode ||
    !validSurvey(pin.survey) ||
    !validSites(pin.centers) ||
    pin.deployment !== mapAbi ||
    !Array.isArray(pin.codes) ||
    ![pin.block, pin.root.address, pin.root.origin, pin.root.project, pin.birth].every(digest) ||
    pin.codes[0] !== pin.root.code ||
    pin.codes.some((v, i) => v !== deployedCode[i]?.codeId) ||
    !(pin.root.charter ? [10, 11].includes(pin.codes.length) : pin.codes.length === 7)
  )
    throw Error('WORLD_BINDING')
  const peer = (i: number) =>
    blake2AsHex(
      u8aConcat(
        stringToU8a('program_from_user'),
        hexToU8a(pin.codes[i]!),
        hexToU8a(pin.root.origin),
      ),
    )
  if (peer(0) !== pin.root.address || peer(3) !== pin.birth) throw Error('WORLD_BINDING')
  if (pin.root.charter) {
    const c = pin.root.charter
    if (
      !('control' in pin) ||
      !pin.control ||
      pin.control.pure !== pin.root.project ||
      ![pin.control.creator, pin.manifest, c.founder, c.bond?.[0]].every(digest) ||
      !Array.isArray(c.committee) ||
      c.committee.length !== 2 ||
      !c.committee.every((v) => /^0x[0-9a-f]{64}$/.test(v)) ||
      c.bond[0] !== peer(8) ||
      c.bond[1] !== pin.codes[8] ||
      pin.workshopCode !== pin.codes[9] ||
      (pin.groups !== undefined &&
        (!Array.isArray(pin.groups) ||
          pin.groups.some(
            (row) =>
              !Array.isArray(row) ||
              row.length !== 3 ||
              new Set(row).size !== 3 ||
              !row.every(digest),
          ))) ||
      !Number.isSafeInteger(pin.control.block) ||
      pin.control.block < 1 ||
      !Number.isSafeInteger(pin.control.index) ||
      pin.control.index < 0
    )
      throw Error('COUNCIL_BINDING')
  } else if ('control' in pin || 'groups' in pin) throw Error('COUNCIL_BINDING')
  return { pin, world: { registry: pin.root.address, world: pin.root.origin, first: pin.block } }
}
