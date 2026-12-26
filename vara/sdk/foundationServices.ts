// Independently check the grant, immutable edition and current production writer.
import { blake2AsHex } from '@polkadot/util-crypto'
import { stringToU8a, hexToU8a, u8aConcat } from '@polkadot/util'
import type { Foundation, Connection, Snapshot } from './foundation.js'
import { councilAt } from './foundationRead.js'
import { gameQuote } from './foundationActions.js'
import { deployedCode } from './foundationHeaders.js'
import { issuedKey } from './business.js'
import { VARA_LOCAL } from './config.js'
import { worldKey } from './protocol.js'
import { actions, type Services, type ServiceAction } from './services.js'
import { query } from './registry.js'
import type { GenesisSnapshot } from './genesis.js'
import type { checkout } from './foundationPay.js'

type Charter = NonNullable<Services['charter']>
type Workshop = NonNullable<Services['workshop']>
type State = [string, boolean, unknown, unknown, [string, string, string, number] | null]
const stateType =
  '(H256,bool,Option<(H256,H256,u32,u32)>,Option<(H256,H256)>,Option<(H256,H256,H256,u32)>)'
function valid(ok: unknown): asserts ok {
  if (!ok) throw Error('SERVICE_UNAVAILABLE')
}
const equal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)

export function foundationServices(
  client: Foundation,
  connection: Connection,
  get: (at: string) => Snapshot,
  snapshot: (s: Snapshot) => Promise<GenesisSnapshot>,
  estimate: ReturnType<typeof checkout>['estimate'],
) {
  const { owner, encode } = client
  const shop = client.peers[9] as `0x${string}`
  const key = (id: number | string) => encode('u64', id)
  async function writerAt(s: Snapshot): Promise<Workshop['writer']> {
    const [writer, old] = await Promise.all([
      s.read(7, 'Governance.Writer', 'Option<(H256,u32,Option<(H256,H256,H256,u32)>)>') as Promise<
        [string, number, State[4]] | null
      >,
      s.read(9, 'Succession.State', stateType) as Promise<State>,
    ])
    valid(writer && BigInt(old[0]) === 0n)
    const [address, version, seal] = writer
    if (version === 1) {
      valid(address === shop && !seal)
      if (old[4]) return { phase: 'sealed' }
      if (old[2] || !old[1]) return { phase: 'pending' }
      return { phase: 'live', address }
    }
    valid(version === 2 && seal && !old[1] && equal(seal, old[4]) && seal[1] === address)
    const salt = blake2AsHex(
      u8aConcat(stringToU8a('MAW/Production/v1'), hexToU8a(shop), hexToU8a(seal[0])),
    )
    const code = deployedCode[9].codeId
    valid(
      address ===
        blake2AsHex(u8aConcat(stringToU8a('program_from_user'), hexToU8a(code), hexToU8a(salt))),
    )
    const view = await connection.api.at(s.at)
    const info = (await view.query.gearProgram!.programStorage!(address)).toJSON() as {
      active?: { codeId: string; state: { initialized: null } }
    }
    valid(info.active?.codeId === code && info.active.state.initialized === null)
    const next = (await query(
      { ...connection, program: address },
      client.target(9, 'Succession.State').payload,
      s.at,
      stateType,
      0,
      4,
    )) as State
    valid(next[0] === shop)
    if (!next[1]) return { phase: 'registered' }
    valid(equal(next[4], seal))
    return { phase: 'live', address }
  }
  async function load(
    map: GenesisSnapshot,
    lookup: string | undefined,
    s: Snapshot,
  ): Promise<Services> {
    valid(map.owner === owner && map.program === client.registry)
    valid(s.at === map.at)
    const row = await councilAt(s)
    const person = map.person
    let charter: Charter | undefined, workshop: Workshop | undefined
    if (row) {
      const { timing } = client
      const { mandate, issuer, registration } = row
      const office = async (role: number, current: typeof row.technical) => {
        const [holder, epoch, pending] = current
        const change =
          pending == null
            ? null
            : ((await s.read(
                7,
                'Offices.Change',
                'Option<(u8,H256,H256,u32,bool,u32,u32,u8,u32)>',
                key(pending),
              )) as Charter['tech']['change'])
        if (pending !== null)
          valid(
            change &&
              change[0] === role &&
              change[1] === holder &&
              change[3] === epoch &&
              !change[7] &&
              change[6] - change[5] === timing[1] - timing[0],
          )
        return { role, holder, epoch, pending, change }
      }
      const [tech, lead, bond, voter, terms] = await Promise.all([
        office(1, row.technical),
        row.leader ? office(2, row.leader) : undefined,
        s.read(8, 'Stake.Position', 'Option<(u32,u32)>', owner.slice(2)) as Promise<
          Charter['bond']
        >,
        person
          ? (s.read(
              7,
              'Governance.Voter',
              'Option<(H256,u64,u32,u32)>',
              key(person.serial),
            ) as Promise<Charter['voter']>)
          : null,
        s.read(8, 'Stake.Terms', '(u32,u128)') as Promise<[number, string | number]>,
      ])
      const [bondBlocks, raw] = terms
      const bondAmount = BigInt(raw)
      if (
        bondBlocks !== timing[4] ||
        bondBlocks <= 0 ||
        bondAmount !== BigInt(timing[5]) ||
        bondAmount <= 0n ||
        (bond && bond[1] - bond[0] !== bondBlocks)
      )
        throw Error('QUOTE_CHANGED')
      charter = {
        stage: mandate[5],
        tech,
        lead,
        bond,
        bondProgram: mandate[2],
        bondBlocks,
        bondAmount,
        voter,
        delivery: mandate[6],
        term: mandate[8],
      }
      if (issuer) {
        const edition = (await s.read(
          2,
          'WorldCatalog.EditionOf',
          'Option<(H256,H256,u32,u32)>',
          encode('(u32,u32,u32)', [10, 1, 1]),
        )) as [string, string, number, number] | null
        valid(
          edition &&
            edition[1] === client.registry &&
            registration[0]?.[1] === edition[0] &&
            equal(issuer[0], [shop, [10, 1, 1], [2, 0], 2]) &&
            issuer[3] &&
            Number(issuer[1]) + Number(issuer[2]) <= 2,
        )
        const writer = await writerAt(s)
        const policyType = '(H256,H256,u64,u32,u32)'
        const policy = (
          writer.address && writer.address !== shop
            ? await query(
                { ...connection, program: writer.address },
                client.target(9, 'Production.Policy').payload,
                s.at,
                policyType,
                0,
                3,
              )
            : await s.read(9, 'Production.Policy', policyType)
        ) as [string, string, number, number, number]
        const [root, ledger, id, cycle, limit] = policy
        valid(
          root === client.registry &&
            ledger === client.peers[5] &&
            id === 1 &&
            cycle > 0 &&
            limit > 0,
        )
        const latest = person
          ? String(
              BigInt((await s.read(5, 'Trade.LatestOrder', 'u64', key(person.serial))) as number),
            )
          : '0'
        const selected = lookup || latest
        const read = (
          method: 'Production.Source' | 'Production.Balance',
          id: number | string,
          type: string,
        ) =>
          query(
            { ...connection, program: writer.address! },
            client.target(9, method, key(id)).payload,
            s.at,
            type,
            0,
            3,
          )
        let order: Workshop['order']
        if (person && selected !== '0') {
          valid(/^[1-9][0-9]{0,19}$/.test(selected) && BigInt(selected) < 2n ** 64n)
          const entry = (await s.read(
            5,
            'Trade.TradeOrder',
            'Option<(u64,u64,u64,u32,u32,u8,u32)>',
            key(selected),
          )) as [number, number, number, number, number, number, number] | null
          valid(
            entry && entry[0] === 1 && entry[1] === person.serial && [1, 2, 3].includes(entry[5]),
          )
          const [, , epoch, start, until, state, end] = entry
          const asset =
            state === 2
              ? issuedKey(worldKey(VARA_LOCAL, client.registry), 10, 1n, BigInt(selected))
              : undefined
          const source =
            asset && writer.address
              ? ((await read(
                  'Production.Source',
                  selected,
                  'Option<(u64,u32,u32,u32)>',
                )) as NonNullable<Workshop['order']>['source'])
              : null
          valid(
            !source ||
              (source[0] === person.serial && source[1] <= map.block && source[3] <= limit),
          )
          order = {
            serial: selected,
            epoch: BigInt(epoch),
            start,
            until,
            state,
            end,
            asset,
            source,
            period: source ? Math.floor((map.block - source[1]) / cycle) : 0,
          }
        }
        const balance =
          person && writer.address
            ? BigInt((await read('Production.Balance', person.serial, 'u128')) as string)
            : undefined
        workshop = {
          shop,
          cycle,
          limit,
          held: Number(issuer[1]),
          issued: Number(issuer[2]),
          since: issuer[3],
          revoked: issuer[4],
          closed: !!issuer[4] || registration[0]?.[2] === 2,
          writer,
          latest,
          order,
          balance,
        }
      }
    }
    return {
      charter,
      workshop,
      block: map.block,
      actor: owner,
      version: person?.controllerVersion,
      resident: person?.serial,
      rules: map.protocol?.rules.version,
      wood: map.wood,
      locked: !!map.transfers.outgoing,
    }
  }
  async function quoteService(shown: Services, action: ServiceAction) {
    valid(actions(shown).includes(action))
    shown = structuredClone(shown)
    const until = shown.block + 100
    const nonce = BigInt(
      '0x' +
        Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) =>
          b.toString(16).padStart(2, '0'),
        ).join(''),
    )
    const tx = await estimate(async (s) => {
      const map = await snapshot(s)
      const state = await load(map, shown.workshop?.order?.serial, s)
      if (!state.rules || state.rules !== shown.rules || state.block < shown.block)
        throw Error('QUOTE_CHANGED')
      valid(
        actions(state).includes(action) &&
          state.actor === shown.actor &&
          state.version === shown.version &&
          state.resident === shown.resident,
      )
      if (action === 'lock' || action === 'withdraw') {
        const charter = state.charter!
        if (
          charter.bondAmount !== shown.charter?.bondAmount ||
          charter.bondBlocks !== shown.charter.bondBlocks ||
          charter.bondProgram !== shown.charter.bondProgram ||
          !equal(charter.bond, shown.charter.bond)
        )
          throw Error('QUOTE_CHANGED')
        return {
          ...client.target(8, action === 'lock' ? 'Stake.Lock' : 'Stake.Withdraw'),
          value: action === 'lock' ? charter.bondAmount : 0n,
        }
      }
      const w = state.workshop!
      const token = state.resident!,
        epoch = state.version!
      valid(
        w.latest === shown.workshop?.latest &&
          w.cycle === shown.workshop.cycle &&
          w.limit === shown.workshop.limit &&
          w.writer.address === shown.workshop.writer.address,
      )
      if (action === 'reserve')
        return gameQuote(client, s, {
          kind: 'reserve',
          nonce,
          until,
          last: BigInt(w.latest),
          token,
          epoch,
        })
      const order = w.order!
      valid(
        order.serial === shown.workshop.order?.serial && order.state === shown.workshop.order.state,
      )
      if (action === 'release')
        return { ...client.target(5, 'Trade.Release', key(order.serial)), value: 0n }
      if (action === 'make')
        return {
          ...client.target(9, 'Craft.Make', encode('(u64,u64)', [order.serial, epoch])),
          value: 0n,
        }
      valid(order.period === shown.workshop.order.period && w.writer.address)
      return {
        ...client.target(
          9,
          'Production.Collect',
          encode('(u64,u64,u32)', [order.serial, epoch, order.period]),
        ),
        program: w.writer.address,
        value: 0n,
      }
    })
    return { ...tx, action, until: action === 'reserve' ? until : undefined }
  }
  return {
    services: (map: GenesisSnapshot, lookup?: string) => load(map, lookup, get(map.at)),
    quoteService,
  }
}
