import { skyHeaders } from './worldRegistryHeaders.js'
import { u8aToHex } from '@polkadot/util'
import { climateHeaders as h } from './genesisHeaders.js'
import { query, type Registry } from './registry.js'
import { worldPoint } from './worldGrid.js'

type Air = [number, number, number, number, number, number, number]
type Cover = [number, number, number, number, number]
const airType = '(i16,u8,u16,u16,u16,i16,u8)'

function supported(reg: Registry) {
  if (
    (reg.deployment !== 22 && reg.deployment !== 23) ||
    !reg.root ||
    reg.root.origin !== reg.program
  )
    throw Error('UNSUPPORTED_DEPLOYMENT')
}
export function decodeAir([temperature, code, cloud, wetSeason, precipitation, wind, flags]: Air) {
  if (
    code > 5 ||
    flags > 7 ||
    wind < -1024 ||
    wind > 1023 ||
    [cloud, wetSeason, precipitation].some((n) => n > 10000)
  )
    throw Error('WORLD_CLIMATE')
  return {
    temperatureDeciC: temperature,
    code,
    cloud,
    wetSeason,
    precipitation,
    wind,
    fog: Boolean(flags & 1),
    storm: Boolean(flags & 2),
    strongWind: Boolean(flags & 4),
  }
}

export async function climateManifest(reg: Registry, at: string) {
  supported(reg)
  const [version, since, seed, slotMs, history, cloudSpacing, airSpacing] = (await query(
    reg,
    h.ClimateManifest,
    at,
    '(u16,u32,u32,u32,u32,u16,u16)',
    0,
    6,
  )) as number[]
  if (
    version !== 1 ||
    !since ||
    slotMs !== 7200000 ||
    history !== 48 ||
    cloudSpacing !== 64 ||
    airSpacing !== 512
  )
    throw Error('WORLD_CLIMATE')
  return { version, since, seed, slotMs, history, cloudSpacing, airSpacing }
}

// Public atmosphere only. It never proves that the plot exists.
export async function regionalWeather(
  reg: Registry,
  at: string,
  plot: number,
  height: number | null = null,
) {
  supported(reg)
  worldPoint(plot)
  if (height !== null && (!Number.isInteger(height) || height < 0 || height > 0xffffffff))
    throw Error('WORLD_HEIGHT')
  const args = reg.api.createType('(u64,Option<u32>)', [plot, height]).toU8a()
  const row = (await query(
    reg,
    h.RegionalWeather + u8aToHex(args).slice(2),
    at,
    'Option<(u32,u32,' + airType + ')>',
    0,
    6,
  )) as [number, number, Air] | null
  if (!row) return null
  if (height !== null && height !== row[0]) throw Error('WORLD_HEIGHT')
  return { height: row[0], slot: row[1], ...decodeAir(row[2]) }
}

// The block hash pins terrain visibility, remaining wood and Gear time together.
export async function environmentAt(reg: Registry, at: string, plot: number) {
  supported(reg)
  worldPoint(plot)
  const args = reg.api.createType('u64', plot).toU8a()
  const row = (await query(
    reg,
    h.EnvironmentAt + u8aToHex(args).slice(2),
    at,
    'Option<(u32,u32,u8,i16,' + airType + ',[u16;5])>',
    0,
    6,
  )) as [number, number, number, number, Air, Cover] | null
  if (!row) return null
  const [height, slot, band, meanDeciC, air, cover] = row
  if (band > 4 || cover.some((n) => n > 10000)) throw Error('WORLD_CLIMATE')
  const [groundSnow, canopySnow, moisture, frost, ice] = cover
  return {
    height,
    slot,
    band,
    meanDeciC,
    ...decodeAir(air),
    groundSnow,
    canopySnow,
    moisture,
    frost,
    ice,
  }
}

export async function skyAt(reg: Registry, at: string, plot: number) {
  supported(reg)
  worldPoint(plot)
  const args = reg.api.createType('(u64,Option<u32>)', [plot, null]).toU8a()
  const row = (await query(
    { ...reg, program: reg.root!.address },
    skyHeaders.SkyAt + u8aToHex(args).slice(2),
    at,
    'Option<(u32,u64,(i32,i32,u8),u64,u8,u32,u32,bool)>',
    0,
    2,
  )) as [number, number, [number, number, number], number, number, number, number, boolean] | null
  if (!row) throw Error('WORLD_SKY')
  return decodeSky(row)
}
export function decodeSky(
  row: [number, number, [number, number, number], number, number, number, number, boolean],
) {
  const [height, elapsed, [latitude, longitude, hemisphere], phase, index, local, daylight, day] =
    row
  const season = (['spring', 'summer', 'autumn', 'winter'] as const)[index]
  if (
    !season ||
    !Number.isSafeInteger(elapsed) ||
    local >= 86400000 ||
    daylight > 86400000 ||
    phase !== elapsed % 31556926080 ||
    day !== (local >= (86400000 - daylight) / 2 && local < (86400000 + daylight) / 2)
  )
    throw Error('WORLD_SKY')
  return { height, elapsed, latitude, longitude, hemisphere, phase, season, local, daylight, day }
}

export async function conditionsAt(reg: Registry, at: string, plot: number) {
  const [sky, air] = await Promise.all([skyAt(reg, at, plot), environmentAt(reg, at, plot)])
  if (!air) return null
  if (sky.height !== air.height || air.slot !== Math.floor(sky.elapsed / 7200000))
    throw Error('WORLD_CLIMATE')
  return { sky, air }
}
