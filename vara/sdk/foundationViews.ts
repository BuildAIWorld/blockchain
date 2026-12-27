// Public queries on a previously finalized game frame. No wallet is required.
import type { Foundation, Snapshot } from './foundation.js'
import type { Neighbor, PublicLine } from './neighborhood.js'
import { region, cleanLine } from './neighborhood.js'
import { travelHistory } from './travel.js'
import { conditionsAt, surveyEvidence } from './foundationRead.js'
import { decodeAir, decodeSky } from './climate.js'

export function frames(client: Foundation) {
  const recent = new Map<string, Snapshot>()
  async function next() {
    const snap = await client.snapshot()
    recent.set(snap.at, snap)
    if (recent.size > 8) recent.delete(recent.keys().next().value!)
    return snap
  }
  function get(at: string) {
    const snap = recent.get(at)
    if (!snap) throw Error('STALE_FRAME')
    return snap
  }
  return { get, next }
}
export function publicViews(client: Foundation, get: ReturnType<typeof frames>['get']) {
  const social = BigInt(client.peers[6]!) !== 0n
  const { encode } = client
  const history = travelHistory(encode, client.owner, (at, survey, args, type) =>
    get(at).read(4, survey ? 'WorldExploration.Exploration' : 'WorldMobility.Journey', type, args),
  )
  async function people(
    s: { at: string; population: number; block: number },
    plots: readonly number[],
  ) {
    const state = get(s.at)
    const regions = new Map(plots.map((p) => [String(region(p)), region(p)]))
    const all: Neighbor[] = []
    for (const [key, [x, z]] of regions) {
      let after = 0,
        size = 0,
        count = 0
      do {
        const [, n, rows] = (await state.read(
          4,
          'Neighborhood.District',
          '(u64,u64,Vec<(u64,u64,u64,u32,Text,u32,u8)>)',
          encode('(i32,i32,u64)', [x, z, after]),
        )) as [number, number, [number, number, number, number, string, number, number][]]
        if (
          !Number.isSafeInteger(n) ||
          n < 0 ||
          n > s.population ||
          rows.length > 32 ||
          (!rows.length && n > count) ||
          (after && n !== size)
        )
          throw Error('DISTRICT')
        size = n
        for (const [serial, id, revision, updated, name, model, gender] of rows) {
          if (
            serial <= after ||
            serial > s.population ||
            String(region(id)) !== key ||
            updated > s.block
          )
            throw Error('RESIDENT_POSITION')
          all.push({ serial, id, revision, updated, name, model, gender })
          after = serial
          count++
        }
      } while (count < size)
      if (count !== size) throw Error('DISTRICT_SIZE')
    }
    return all
  }
  async function messages(at: string, plot: number, before = 0): Promise<PublicLine[]> {
    if (!social) return []
    const rows = (await get(at).read(
      6,
      'Conversation.Messages',
      'Vec<(u64,u64,u64,u64,u64,u32,u64,Text)>',
      encode('(u64,u64)', [plot, before]),
    )) as [number, number, number, number, number, number, number, string][]
    if (rows.length > 8) throw Error('PAGE')
    return rows.map(([seq, id, serial, epoch, revision, block, timestamp, text]) => {
      if (
        id !== plot ||
        !Number.isSafeInteger(seq) ||
        seq < 1 ||
        (before && seq >= before) ||
        !Number.isSafeInteger(timestamp) ||
        timestamp <= 0 ||
        timestamp > 8640000000000000
      )
        throw Error('MESSAGE')
      before = seq
      return {
        seq,
        plot,
        serial,
        epoch: BigInt(epoch),
        revision,
        block,
        timestamp,
        text: cleanLine(text),
      }
    })
  }
  async function sky(at: string, id: number) {
    const row = (await get(at).read(
      1,
      'WorldSky.SkyAt',
      'Option<(u32,u64,(i32,i32,u8),u64,u8,u32,u32,bool)>',
      encode('(u64,Option<u32>)', [id, null]),
    )) as Parameters<typeof decodeSky>[0] | null
    if (!row) throw Error('WORLD_SKY')
    return decodeSky(row)
  }
  async function weather(at: string, id: number) {
    const row = (await get(at).read(
      1,
      'WorldClimate.RegionalWeather',
      'Option<(u32,u32,(i16,u8,u16,u16,u16,i16,u8))>',
      encode('(u64,Option<u32>)', [id, null]),
    )) as [number, number, Parameters<typeof decodeAir>[0]] | null
    return row ? { height: row[0], slot: row[1], ...decodeAir(row[2]) } : null
  }
  async function conditions(at: string, id: number) {
    const result = await conditionsAt(get(at), id)
    if (!result.local) return null
    const [height, slot, band, meanDeciC, air, [groundSnow, canopySnow, moisture, frost, ice]] =
      result.local
    return {
      sky: decodeSky(result.sky),
      air: {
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
      },
    }
  }
  async function surface(at: string, id: number) {
    const row = (await get(at).read(
      4,
      'WorldSurface.SurfaceAt',
      'Option<([i32;4],i32,u16,u8,bool,i8,i16,i16)>',
      encode('u64', id),
    )) as Awaited<ReturnType<typeof conditionsAt>>['surface']
    if (!row) return null
    const [cornersDm, heightDm, reliefDm, water, mixed, terrain, forest, vein] = row
    if (
      heightDm !== Math.floor(cornersDm.reduce((n, m) => n + m, 0) / 4) ||
      reliefDm !== Math.max(...cornersDm) - Math.min(...cornersDm) ||
      water > 3 ||
      (water ? terrain !== 1 - water : terrain < 1 || terrain > 4) ||
      [forest, vein].some((n) => n < -1024 || n > 1023)
    )
      throw Error('WORLD_SURFACE')
    const habitat = (await get(at).read(
      4,
      'WorldSurface.Habitat',
      'Option<(u8,u8,i16)>',
      encode('u64', id),
    )) as [number, number, number] | null
    if (!habitat || habitat[0] > 15 || habitat[1] > 2 || habitat[2] < -1024 || habitat[2] > 1023)
      throw Error('WORLD_HABITAT')
    const [ports, family, moisture] = habitat
    const watershed = (await get(at).read(
      4,
      'WorldSurface.Watershed',
      'Option<([i8;4],u8,Option<i16>,Option<(u8,i16)>)>',
      encode('u64', id),
    )) as [number[], number, number | null, [number, number] | null] | null
    if (!watershed) throw Error('WORLD_WATERSHED')
    const [drift, kind, levelDm, outletRow] = watershed
    if (
      drift.length !== 4 ||
      drift.some((n) => Math.abs(n) > 115) ||
      kind > 6 ||
      (kind === 6 ? 3 : Math.min(kind, 2)) !== water ||
      (levelDm === null) !== (kind === 0 || kind === 2) ||
      (kind === 1 && levelDm !== 0) ||
      (kind === 6) !== !!outletRow ||
      (outletRow &&
        (outletRow[0] > 3 ||
          !(ports & (1 << outletRow[0])) ||
          outletRow[1] < 0 ||
          outletRow[1] >= levelDm!))
    )
      throw Error('WORLD_WATERSHED')
    const flow = {
      kind,
      levelDm,
      outlet: outletRow ? { side: outletRow[0], levelDm: outletRow[1] } : null,
    }
    return {
      cornersDm,
      drift,
      flow,
      heightDm,
      reliefDm,
      water,
      mixed,
      terrain,
      forest,
      vein,
      ports,
      family,
      moisture,
    }
  }
  return {
    ...history,
    social,
    people,
    messages,
    sky,
    weather,
    conditions,
    surface,
    evidence: (at: string, round: number) => surveyEvidence(get(at), round),
  }
}
