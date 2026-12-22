import { test } from 'node:test'
import assert from 'node:assert/strict'
import { TypeRegistry } from '@polkadot/types'
import { u8aToHex } from '@polkadot/util'
import { climateManifest, regionalWeather, environmentAt } from '../sdk/climate.js'
import type { Registry } from '../sdk/registry.js'
import { climateHeaders } from '../sdk/genesisHeaders.js'
import { clockPolicy } from '../sdk/worldRegistry.js'

test('climate accepts v22 and v23 ledgers and canonical coordinates', async () => {
  const reg = { deployment: 22, program: 'A', root: { origin: 'A' } } as Registry
  for (const deployment of [8, 19, 20, 21, 24]) {
    await assert.rejects(environmentAt({ ...reg, deployment }, 'at', 0), /UNSUPPORTED_DEPLOYMENT/)
  }
  assert.deepEqual(clockPolicy(22), clockPolicy(20))
  await assert.rejects(climateManifest({ ...reg, program: 'B' }, 'at'), /UNSUPPORTED_DEPLOYMENT/)
  await assert.rejects(environmentAt(reg, 'at', 65536 + 2 ** 39 + 2 ** 19))
  await assert.rejects(regionalWeather(reg, 'at', 0, 2 ** 32), /WORLD_HEIGHT/)
})
test('route six decodes snow, negative temperatures and flags at one pinned hash', async () => {
  const codec = new TypeRegistry()
  const weather = '(i16,u8,u16,u16,u16,i16,u8)'
  const air = [-125, 5, 9000, 8000, 6900, -850, 5]
  let visible = true
  const reg = {
    deployment: 22,
    program: 'A',
    root: { origin: 'A' },
    api: codec,
    owner: 'B',
    ws: {
      async send(method: string, params: unknown[]) {
        assert.equal(method, 'gear_calculateReplyForHandle')
        assert.equal(params.at(-1), 'pin')
        const header = (params[2] as string).slice(0, 34)
        const data =
          header === climateHeaders.ClimateManifest
            ? codec.createType('(u16,u32,u32,u32,u32,u16,u16)', [1, 9, 0, 7200000, 48, 64, 512])
            : header === climateHeaders.RegionalWeather
              ? codec.createType('Option<(u32,u32,' + weather + ')>', [569, 12, air])
              : codec.createType(
                  'Option<(u32,u32,u8,i16,' + weather + ',[u16;5])>',
                  visible ? [569, 12, 1, -10, air, [4400, 1700, 0, 0, 0]] : null,
                )
        return {
          code: { Success: 'Manual' },
          payload: header.slice(0, 30) + '0600' + u8aToHex(data.toU8a()).slice(2),
        }
      },
    },
  } as unknown as Registry
  assert.equal((await climateManifest(reg, 'pin')).history, 48)
  const local = await environmentAt(reg, 'pin', 0)
  assert.deepEqual(await environmentAt({ ...reg, deployment: 23 }, 'pin', 0), local)
  assert.deepEqual(clockPolicy(23), clockPolicy(22))
  assert.equal(local?.temperatureDeciC, -125)
  assert.equal(local?.canopySnow, 1700)
  assert.equal(local?.strongWind, true)
  assert.equal(local?.storm, false)
  assert.equal(local?.fog, true)
  assert.equal((await regionalWeather(reg, 'pin', 0, 569))?.wind, -850)
  await assert.rejects(regionalWeather(reg, 'pin', 0, 570), /WORLD_HEIGHT/)
  visible = false
  assert.equal(await environmentAt(reg, 'pin', 0), null)
  for (const wind of [-1025, 1024]) {
    air[5] = wind
    await assert.rejects(regionalWeather(reg, 'pin', 0), /WORLD_CLIMATE/)
  }
  air[5] = -850
  air[2] = 10001
  await assert.rejects(regionalWeather(reg, 'pin', 0), /WORLD_CLIMATE/)
})

test('sky and local cover must use the same height and weather slot', async () => {
  const codec = new TypeRegistry()
  let height = 569,
    slot = 12
  const reg = {
    deployment: 23,
    program: 'ledger',
    root: { origin: 'ledger', address: 'sky' },
    api: codec,
    ws: {
      async send(_: string, params: unknown[]) {
        assert.equal(params.at(-1), 'pin')
        const sky = params[1] === 'sky'
        const bytes = sky
          ? codec.createType('Option<(u32,u64,(i32,i32,u8),u64,u8,u32,u32,bool)>', [
              569,
              86400000,
              [40000000, 90000000, 5],
              86400000,
              0,
              21600000,
              43200000,
              true,
            ])
          : codec.createType('Option<(u32,u32,u8,i16,(i16,u8,u16,u16,u16,i16,u8),[u16;5])>', [
              height,
              slot,
              1,
              0,
              [1, 0, 0, 0, 0, 0, 0],
              [0, 0, 0, 0, 0],
            ])
        return {
          code: { Success: 'Manual' },
          payload:
            String(params[2]).slice(0, 30) +
            (sky ? '0200' : '0600') +
            u8aToHex(bytes.toU8a()).slice(2),
        }
      },
    },
  } as unknown as Registry
  const { conditionsAt } = await import('../sdk/climate.js')
  assert.equal((await conditionsAt(reg, 'pin', 0))?.sky.season, 'spring')
  height++
  await assert.rejects(conditionsAt(reg, 'pin', 0), /WORLD_CLIMATE/)
  height--
  slot++
  await assert.rejects(conditionsAt(reg, 'pin', 0), /WORLD_CLIMATE/)
})
