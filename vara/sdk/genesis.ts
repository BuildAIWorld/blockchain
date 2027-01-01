import { neighborhood } from './neighborhood.js'
import {
  actions,
  assertReleased,
  residentServices,
  serviceCall,
  type ServiceAction,
  type Services,
} from './services.js'
import { conditionsAt, skyAt, regionalWeather } from './climate.js'
import { travelCalls, type Location } from './travel.js'
import { surfaceAt } from './surface.js'
import { money, paymentOrder, title, supply, estateOrder } from './assets.js'
import { verifyModules, lifecycle, protection, checkModule } from './lifecycle.js'
import { address } from './address.js'
import { u8aToHex } from '@polkadot/util'
import type { PlayerSession, WalletConnection } from '@myaiworld/protocol'
import type { Signer } from '@polkadot/types/types'
import { varaAddress } from './identity.js'
import {
  ledger,
  pricing,
  interfaces,
  objectKey,
  objectKinds,
  pageV9,
  readProtocol,
  receiptV9,
} from './protocol.js'
import { typeAt, birthEdition, matchesEdition, namespace, editionOf } from './catalog.js'
import { isBirthplace, validBirth, birthPayload, type Appearance } from './birth.js'
import { genesisScope } from './worldRegistry.js'
import {
  deploymentVersion,
  moduleCodes,
  registryPin,
  worldOrigin,
  projectAccount,
  wildernessProgram as program,
} from './genesisDeployment.js'
import { amount, query, unit } from './registry.js'
import { connectReader, finalize, signingAccount } from './transactions.js'
import { worldPoint } from './worldGrid.js'

type Offer = [number, string, string, number, number]
type BirthRecord = [number, number, number, number, string, string, number, number]
const commands = {
  explore: 1,
  buy: 2,
  harvest: 3,
  prepare: 4,
  offer: 7,
  accept: 8,
  cancel: 9,
  decline: 10,
} as const
export type Handover =
  | { action: 'offer'; serial: number; target: string }
  | { action: 'accept' | 'cancel' | 'decline'; serial: number; target: string; ticket: number }

const guardActions = { propose: 11, confirm: 12, cancel: 13, veto: 14, cleanup: 15 } as const
export type ProtectionRequest = { serial: number; version: bigint; revision: bigint } & (
  | { action: 'propose'; guardian: string | null; delay: number }
  | { action: 'confirm' | 'cancel' | 'cleanup' }
  | { action: 'veto'; ticket: number }
)
function nonceId() {
  return BigInt(u8aToHex(crypto.getRandomValues(new Uint8Array(16)))).toString()
}
type Party = string | [string, number]
type Row = [
  number,
  Party,
  Party,
  boolean,
  number,
  number,
  number,
  number,
  number,
  boolean,
  [number, number],
  number,
]
type Status = [
  number,
  number,
  number,
  number,
  string,
  number,
  number[],
  [number, number[], string] | null,
]
const zero = '0x' + '00'.repeat(32)
export type Action = 'birth' | 'explore' | 'buy' | 'expire' | 'wood' | 'ore' | 'prepare'
type LegacyProtocol = Awaited<ReturnType<typeof readProtocol>>
type GameProtocol = Omit<LegacyProtocol, 'rules' | 'terrain' | 'grid'> & {
  grid: LegacyProtocol['grid'] | 2
  terrain: LegacyProtocol['terrain'] | 7
  rules: Omit<LegacyProtocol['rules'], 'explore' | 'buy' | 'priority' | 'players' | 'batch'> & { batch: number; players: number } &
    Partial<
      Pick<import('./foundationRules.js').GameRules, 'explore' | 'buy' | 'priority' | 'travel' | 'limits'>
    > &
    Partial<
      Record<
        | 'travelBurnBps'
        | 'exploreBurnBps'
        | 'buyBurnBps'
        | 'birthBurnBps'
        | 'transferBurnBps'
        | 'speechCooldown'
        | 'speechProofTtl',
        number
      >
    >
}
export type GenesisClient = Awaited<ReturnType<typeof openGenesis>>
type HistoricalFrame = Awaited<ReturnType<GenesisClient['snapshot']>>
export type GenesisSnapshot = Omit<HistoricalFrame, 'seed' | 'plots' | 'protocol' | 'habitable'> & {
  protocol: Omit<GameProtocol, 'wood' | 'ore' | 'terrain'> & { terrain: 8 }
  generated: { wood: number; ore: number }
  plots: Omit<HistoricalFrame['plots'][number], 'sale'>[]
}
export async function openGenesis(
  genesis: string,
  player: PlayerSession | undefined,
  signers: WeakMap<WalletConnection, Signer>,
) {
  const { calls, birth: birthHeaders } = interfaces(deploymentVersion)
  const {
    registry: reader,
    head,
    close,
  } = await connectReader(player ?? { network: 'vara', genesis }, program, true)
  const registry = { ...reader, deployment: deploymentVersion, root: registryPin }
  const { api, owner } = registry
  try {
    const opened = await head()
    const v11 = deploymentVersion >= 11
    const dynamic = deploymentVersion >= 12
    const modern = 'ObjectId' in calls ? calls : undefined
    const protocol =
      deploymentVersion >= 9
        ? await readProtocol(registry, opened, worldOrigin, deploymentVersion)
        : undefined
    const [initialSide, cap, centers, fee, price, priority, window, batch, developer] =
      (await query(
        registry,
        calls.Config,
        opened,
        '(u32,u64,Vec<u64>,u128,u128,u32,u32,u8,H256)',
      )) as [number, number, number[], string, string, number, number, number, string]
    if (
      developer !== projectAccount ||
      (protocol &&
        (priority !== protocol.rules.priority ||
          window !== protocol.rules.window ||
          batch !== protocol.rules.batch)) ||
      initialSide !== 256 ||
      Number(cap) !== 39765626880 ||
      BigInt(fee) !== (protocol?.rules.explore ?? unit / 100n) ||
      BigInt(price) !== (protocol?.rules.buy ?? unit) ||
      centers.length !== 12 ||
      new Set(centers).size !== centers.length
    )
      throw Error('CONFIG')
    const encode = (type: string, data: unknown) =>
      u8aToHex(api.createType(type, data).toU8a()).slice(2)

    const scope = deploymentVersion >= 13 ? encode('(u32,u32)', genesisScope) : ''
    const census = async (at: string) =>
      (await query(registry, calls.Census, at, '(H256,u64,u64,u16)')) as [
        string,
        number,
        number,
        number,
      ]
    const [birthProgram, , , schemaVersion] = await census(opened)
    if (schemaVersion !== (protocol?.schema ?? 5)) throw Error('BIRTH_VERSION')
    const rules = async (at: string) =>
      (await query(registry, calls.BirthRules, at, '(u128,Vec<u64>)')) as [string, number[]]
    const [birthFee, initialPopulation] = await rules(opened)
    const handoverFee = BigInt((await query(registry, calls.HandoverFee, opened, 'u128')) as string)
    if (
      BigInt(birthFee) !== (protocol?.rules.birth ?? unit) ||
      handoverFee !== (protocol?.rules.transfer ?? unit) ||
      initialPopulation.length !== centers.length
    )
      throw Error('BIRTH_RULES')
    let originPopulation = initialPopulation
    const [target, entry, models] = (await query(
      { ...registry, program: birthProgram },
      birthHeaders.Binding,
      opened,
      '(H256,H128,u32)',
    )) as [string, string, number]
    if (target !== program || entry !== calls.Enroll || models !== 24) throw Error('BINDING')
    if (v11) await verifyModules(registry, opened, birthProgram, moduleCodes)
    const travel = travelCalls(registry)
    const mobile = deploymentVersion === 23
    const surveyLimit = mobile ? await travel.limits(opened) : batch
    const activeAt = async (at: string) =>
      dynamic ? readProtocol(registry, at, worldOrigin, deploymentVersion) : protocol
    async function roundTerms(at: string) {
      return dynamic
        ? ((await query(registry, pricing(registry).RoundTerms, at, '(u32,u32,Option<u32>)')) as [
            number,
            number,
            number | null,
          ])
        : undefined
    }
    function authority(epoch: bigint | undefined, version: number | undefined) {
      if (!protocol) return ''
      if (!epoch || !version) throw Error('CONTROLLER_VERSION')
      return encode('(u64,u32)', [epoch, version])
    }
    async function resolveObject(kind: keyof typeof objectKinds, id: number | bigint) {
      if (!protocol || !modern) throw Error('UNSUPPORTED_DEPLOYMENT')
      const canonical = objectKey(protocol.world, kind, id)
      const row = (await query(
        registry,
        modern.ObjectId + encode('(u8,u64)', [objectKinds[kind], id]),
        await head(),
        'Option<(H256,H256,u8,u64)>',
      )) as [string, string, number, number | string] | null
      if (!row) return undefined
      if (
        row[0] !== genesis ||
        row[1] !== worldOrigin ||
        row[2] !== objectKinds[kind] ||
        BigInt(row[3]) !== BigInt(id)
      )
        throw Error('OBJECT_MISMATCH')
      return canonical
    }
    // Only an authority preview. Ownership, ticket, balance and other checks stay on chain.
    async function canAct(serial: number | bigint, version: bigint, action: keyof typeof commands) {
      if (!protocol || !modern) throw Error('UNSUPPORTED_DEPLOYMENT')
      if (
        owner === zero ||
        !Object.hasOwn(commands, action) ||
        version < 1n ||
        version >= 1n << 64n
      )
        return false
      objectKey(protocol.world, 'resident', serial)
      const at = await head()
      const active = await activeAt(at)
      return (
        (await query(
          registry,
          modern.CanAct +
            encode('(H256,(u8,u64),(u64,u32),u8)', [
              owner,
              [objectKinds.resident, serial],
              [version, active!.rules.version],
              commands[action],
            ]),
          at,
          'bool',
        )) === true
      )
    }
    async function resident(at: string, holder = owner) {
      if (holder === zero) return
      const token = Number(await query(registry, calls.TokenOf + holder.slice(2), at, 'u64'))
      if (!token) return
      if (!Number.isSafeInteger(token)) throw Error('RESIDENT_ID')
      let controllerVersion: bigint | undefined
      if (protocol && modern) {
        const controller = (await query(
          registry,
          modern.Controller + encode('u64', token),
          at,
          'Option<(H256,u64)>',
        )) as [string, number | string] | null
        if (!controller || controller[0] !== holder || BigInt(controller[1]) < 1n)
          throw Error('CONTROLLER_VERSION')
        controllerVersion = BigInt(controller[1])
      }
      const row = (await query(
        registry,
        calls.TokenMetadata + encode('u64', token),
        at,
        'Option<(H256,H256,H256,(u64,u64,u32,u64,H256,Text,u32,u8))>',
      )) as [string, string, string, BirthRecord] | null
      if (!row || row[3][0] !== token) throw Error('RESIDENT_METADATA')
      const [signer, source, issuer, [serial, tile, height, time, message, name, model, gender]] =
        row
      return {
        serial,
        controllerVersion,
        residentId: protocol ? objectKey(protocol.world, 'resident', token) : undefined,
        tile,
        height,
        time,
        message,
        name,
        model,
        gender,
        birthAddress: varaAddress(signer),
        birthSigner: signer,
        owner: holder,
        program: source,
        birthProgram: issuer,
        collection: program,
        genesis,
      }
    }

    async function escrowFor(at: string, serial: number, ticket: number) {
      const row = (await query(
        registry,
        pricing(registry).OfferTerms + encode('u64', serial),
        at,
        'Option<(u64,u32,u128)>',
      )) as [number, number, string | number] | null
      if (!row || row[0] !== ticket) throw Error('STALE')
      return BigInt(row[2])
    }
    async function handovers(at: string, holder = owner) {
      const [revision, minted, current, rows, ttl] = (await query(
        registry,
        calls.Handovers + holder.slice(2),
        at,
        '(u64,bool,Option<(u64,H256,H256,u64,u32)>,Vec<(u64,H256,H256,u64,u32)>,u32)',
      )) as [number, boolean, Offer | null, Offer[], number]
      if (!dynamic && protocol && ttl !== protocol.rules.ttl) throw Error('RULE_VERSION')
      function offer([serial, from, to, ticket, expires]: Offer) {
        return { serial, from: varaAddress(from), target: varaAddress(to), ticket, expires }
      }
      return {
        revision,
        minted,
        ttl,
        outgoing: current ? offer(current) : undefined,
        incoming: rows.map(offer),
      }
    }

    async function load(at: string, count: number) {
      const rows: Row[] = []
      while (rows.length < count) {
        const page = (await query(
          registry,
          calls.Page + encode('u64', (rows.at(-1)?.[0] ?? -1) + 1),
          at,
          protocol ? pageV9 : 'Vec<(u64,H256,H256,bool,i8,u32,u32,u32,u32,bool,[u32;2],u8)>',
        )) as Row[]
        if (!page.length) throw Error('PAGE')
        rows.push(...page)
      }
      function party(value: Party) {
        if (typeof value === 'string')
          return { wallet: value === zero ? undefined : value, serial: undefined }
        const [wallet, serial] = value
        if ((wallet === zero) !== (serial === 0) || !Number.isSafeInteger(serial))
          throw Error('PLOT_HOLDER')
        return { wallet: serial ? wallet : undefined, serial: serial || undefined }
      }
      return rows.map(
        ([id, found, title, sale, elevation, wood, ore, until, round, prepared, initial, mask]) => {
          const discoverer = party(found),
            owner = party(title)
          return {
            id,
            ...worldPoint(id),
            prepared,
            initial,
            mask,
            discoverer: discoverer.wallet,
            discovererSerial: discoverer.serial,
            owner: owner.wallet,
            ownerSerial: owner.serial,
            sale,
            elevation,
            wood,
            ore,
            until,
            round,
          }
        },
      )
    }
    let cache: { version: string; plots: Awaited<ReturnType<typeof load>> } | undefined
    // Keep only a public lookup key. Never restore a signature or resubmit a payment.
    const storageKey = ['wilderness', genesis, program, owner].join('/')
    let recent: string | undefined
    try {
      const stored = globalThis.localStorage?.getItem(storageKey)
      if (stored && /^[1-9][0-9]{0,38}$/.test(stored) && BigInt(stored) < 2n ** 128n)
        recent = stored
    } catch {
      /* Storage can be disabled. */
    }
    function submitted(nonce: string) {
      recent = nonce
      try {
        globalThis.localStorage?.setItem(storageKey, nonce)
      } catch {
        /* Use the live session. */
      }
    }
    const statusAt = async (at: string) =>
      (await query(
        registry,
        calls.Status + owner.slice(2),
        at,
        '(u32,u32,u32,u64,u128,u64,Vec<u64>,Option<(u32,Vec<u64>,u128)>)',
      )) as Status
    async function snapshot() {
      return readSnapshot(await head())
    }
    async function readSnapshot(at: string) {
      const [block, round, deadline, count, burn, sales, pending, last] = await statusAt(at)
      const [harvests, wood, ore] = (await query(
        registry,
        calls.Inventory + owner.slice(2),
        at,
        '(u64,u64,u64)',
      )) as [number, number, number]
      const [side, active, seed, prepared] = (await query(
        registry,
        calls.Territory,
        at,
        '(u32,u64,u32,u64)',
      )) as [number, number, number, number]
      const [, population, habitable, schema] = await census(at)
      if (originPopulation.reduce((a, b) => a + b, 0) !== population)
        originPopulation = (await rules(at))[1]
      const [person, transfers, current, roundInfo] = await Promise.all([
        resident(at),
        handovers(at),
        activeAt(at),
        roundTerms(at),
      ])
      const terms = current?.rules
      if (terms && terms.ttl !== transfers.ttl) throw Error('RULE_VERSION')
      const outgoing = transfers.outgoing
      const transferPrice =
        dynamic && outgoing
          ? await escrowFor(at, outgoing.serial, outgoing.ticket)
          : (terms?.transfer ?? handoverFee)
      const birthPrice = terms?.birth ?? BigInt(birthFee)
      const prices = (unitPrice: bigint, limit = batch) =>
        Array.from({ length: limit + 1 }, (_, n) => amount(BigInt(n) * unitPrice))
      const version = [count, sales, harvests, prepared, active, transfers.revision].join('/')
      if (cache?.version !== version) cache = { version, plots: await load(at, count) }
      return {
        at,
        program,
        deployment: deploymentVersion,
        worldVersion: undefined as number | undefined,
        surveyLimit,
        position: mobile && person ? await travel.position(at, person.serial) : undefined,
        protocol: current as GameProtocol | undefined,
        buyTotals: prices(terms?.buy ?? BigInt(price)),
        exploreTotals: prices(terms?.explore ?? BigInt(fee), surveyLimit),
        nextRuleBlock: roundInfo?.[2],
        lifecycle: v11 ? await lifecycle(registry, at) : undefined,
        protection: v11 && person ? await protection(registry, at, person.serial) : undefined,
        person,
        transfers,
        population,
        originPopulation,
        birthFee: amount(birthPrice),
        handoverFee: amount(transferPrice),
        handoverShare: amount(transferPrice / 2n) as string | undefined,
        birthShare: amount(birthPrice / 2n) as string | undefined,
        habitable,
        schema,
        latest: recent ? await receipt(recent, at) : undefined,
        wood,
        ore,
        side,
        active,
        seed,
        cap: Number(cap),
        centers,
        priority: (terms?.priority ?? priority) as number | undefined,
        window: roundInfo?.[1] ?? window,
        batch,
        developer,
        block,
        round,
        deadline,
        plots: cache.plots,
        burn: amount(BigInt(burn)) as string | undefined,
        sales,
        pending,
        last,
        owner: owner === zero ? undefined : owner,
      }
    }
    async function receipt(nonce: string, at?: string) {
      const result = (await query(
        registry,
        calls.Receipt + owner.slice(2) + encode('u128', nonce),
        at ?? (await head()),
        protocol ? receiptV9 : 'Option<(u8,u8,u32,Vec<u64>,u128,u128)>',
      )) as [number, number, number, number[], string, string, number?] | null
      if (!result) return undefined
      const [action, state, round, ids, paid, refund, ruleVersion] = result
      return {
        action,
        state,
        nonce,
        ruleVersion,
        round,
        ids,
        paid: amount(BigInt(paid)),
        refund: amount(BigInt(refund)),
      }
    }
    async function quoteTravel(
      displayed: {
        person?: { serial: number; controllerVersion?: bigint }
        position?: Location
        protocol: GameProtocol | undefined
        round: number
      },
      route: readonly number[],
      fare: bigint,
      selection: readonly number[] = [],
    ) {
      if (!mobile || !displayed.position || !displayed.person || !displayed.protocol)
        throw Error('POSITION_REQUIRED')
      if (!player || player.expiresAt <= Date.now()) throw Error('SESSION')
      const { serial, controllerVersion } = displayed.person
      const { round } = displayed
      const origin = { ...displayed.position }
      const terms = displayed.protocol.rules
      const path = [...route],
        targets = [...selection]
      if (!controllerVersion || targets.length > surveyLimit) throw Error('SELECTION')
      async function validate(at: string) {
        const [person, pos, state, transfer] = await Promise.all([
          resident(at),
          travel.position(at, serial),
          lifecycle(registry, at),
          handovers(at),
        ])
        checkModule(state, targets.length ? 1 : 0)
        if (
          person?.serial !== serial ||
          person.controllerVersion !== controllerVersion ||
          transfer.outgoing ||
          pos.id !== origin.id ||
          pos.revision !== origin.revision
        )
          throw Error('STALE')
        if (targets.length) {
          const [, current, deadline, , , , pending] = await statusAt(at)
          const info = await roundTerms(at)
          if (
            current !== round ||
            pending.length ||
            (deadline && state.height >= deadline) ||
            info?.[0] !== terms.version ||
            (!deadline && info[2] && state.height + info[1] > info[2])
          )
            throw Error('QUOTE_CHANGED')
        }
        return state.height
      }
      const at = await head()
      const current = await activeAt(at)
      if (
        !current ||
        current.rules.version !== terms.version ||
        current.rules.explore !== terms.explore
      )
        throw Error('QUOTE_CHANGED')
      const validBefore = Math.min(0xffffffff, (await validate(at)) + 120)
      const nonce = nonceId()
      const payload = await travel.payload(
        at,
        nonce,
        serial,
        origin,
        path,
        fare,
        targets,
        round,
        controllerVersion,
        terms.version,
        validBefore,
      )
      const deposit = current.rules.explore * BigInt(targets.length)
      const tx = await transaction(program, nonce, payload, 48000000000, fare + deposit, {
        version: terms.version,
        validBefore,
        validate,
      })
      return {
        ...tx,
        path,
        targets,
        fare: amount(fare),
        deposit: amount(deposit),
        validBefore,
        origin,
      }
    }

    async function quote(
      action: Action,
      ids: number[],
      round: number,
      profile?: Appearance,
      displayed?: { protocol: GameProtocol | undefined; block: number },
    ) {
      if (!player || player.genesis !== genesis || player.expiresAt <= Date.now())
        throw Error('SESSION')
      if (
        action !== 'expire' &&
        (!ids.length || ids.length > batch || new Set(ids).size !== ids.length)
      )
        throw Error('SELECTION')
      const at = await head()
      const state = v11 ? await lifecycle(registry, at) : undefined
      if (state)
        checkModule(
          state,
          { expire: 0, explore: 1, buy: 2, wood: 3, ore: 3, prepare: 3, birth: 4 }[action],
        )
      const terms = (await activeAt(at))?.rules
      const paid = ['buy', 'birth', 'explore'].includes(action)
      if (dynamic && paid && displayed?.protocol?.rules.version !== terms?.version)
        throw Error('QUOTE_CHANGED')
      const height = state?.height ?? 0
      const validBefore = Math.min(0xffffffff, height + 120)
      // Legacy wallet requests do not include a confirmed origin and revision.
      if (registry.deployment === 23 && action === 'explore') throw Error('POSITION_REQUIRED')
      if (dynamic && action === 'explore') {
        const info = await roundTerms(at)
        const [, currentRound, deadline] = await statusAt(at)
        if (
          currentRound !== round ||
          (deadline !== 0 && height >= deadline) ||
          info?.[0] !== terms?.version ||
          (deadline === 0 && info?.[2] && height + info[1] > info[2])
        )
          throw Error('QUOTE_CHANGED')
      }
      const endpoint = action === 'birth' ? birthProgram : program
      let token = 0
      let epoch: bigint | undefined
      if (action !== 'expire') {
        const [registered, transfer] = await Promise.all([resident(at), handovers(at)])
        if (transfer.outgoing) throw Error('TRANSFER_LOCKED')
        token = registered?.serial ?? 0
        epoch = registered?.controllerVersion
        if (action === 'birth') {
          const tile = cache?.plots.find((p) => p.id === ids[0])
          if (
            registered ||
            transfer.minted ||
            ids.length !== 1 ||
            !tile ||
            !isBirthplace(tile) ||
            !profile ||
            !validBirth(profile, deploymentVersion >= 14 ? 0xffffffff : 24) ||
            (profile.edition && deploymentVersion < 14)
          )
            throw Error('BIRTH')
          if (
            deploymentVersion >= 14 &&
            !matchesEdition(await typeAt(registry, at, 1, profile.model), profile.edition)
          )
            throw Error('QUOTE_CHANGED')
        } else if (!registered) throw Error('NOT_BORN')
      }
      const resource = action === 'wood' || action === 'ore' ? action : undefined
      const remaining = resource ? cache?.plots.find((p) => p.id === ids[0])?.[resource] : undefined
      if (resource && (!remaining || ids.length !== 1)) throw Error('NO_RESOURCE')
      const nonce = nonceId()
      if (action === 'prepare' && ids.length !== 1) throw Error('SELECTION')
      const payload =
        action === 'birth' && profile
          ? birthPayload(
              encode,
              birthHeaders.Born,
              nonce,
              ids[0]!,
              profile,
              terms?.version,
              dynamic ? validBefore : undefined,
              scope,
            )
          : resource
            ? calls.Harvest +
              encode('(u128,u64,u64,u8,u32,u32)', [
                nonce,
                token,
                ids[0],
                resource === 'wood' ? 0 : 1,
                remaining,
                1,
              ])
            : action === 'prepare'
              ? calls.PrepareLand + encode('(u128,u64,u64)', [nonce, token, ids[0]])
              : action === 'buy'
                ? calls.Buy + encode('(u128,u64,Vec<u64>)', [nonce, token, ids])
                : action === 'expire'
                  ? calls.Expire + encode('(u128,u32)', [nonce, round])
                  : calls.Register + encode('(u128,u64,u32,Vec<u64>)', [nonce, token, round, ids])
      const value =
        action === 'buy' || action === 'explore'
          ? (action === 'buy' ? (terms?.buy ?? BigInt(price)) : (terms?.explore ?? BigInt(fee))) *
            BigInt(ids.length)
          : action === 'birth'
            ? (terms?.birth ?? BigInt(birthFee))
            : 0n
      const gas = action === 'birth' ? 65000000000 : 48000000000
      const suffix =
        action === 'expire' || action === 'birth' || !protocol
          ? ''
          : authority(epoch, terms?.version)
      let revision = ''
      if (v11 && (resource || action === 'prepare')) {
        const deed = await title(registry, await head(), ids[0]!)
        if (!deed || deed.order) throw Error('STALE')
        revision = encode('u64', deed.revision)
      }
      let validity = ''
      if (dynamic && paid && action !== 'birth') {
        validity = encode('u32', validBefore)
        if (action === 'buy') {
          const mask = ids.reduce((bits, id, i) => {
            const plot = cache?.plots.find((p) => p.id === id)
            if (!plot || !displayed || (displayed.block < plot.until && height >= plot.until))
              throw Error('QUOTE_CHANGED')
            return bits | (height < plot.until ? 1 << i : 0)
          }, 0)
          validity += encode('u8', mask)
        }
      }
      return transaction(
        endpoint,
        nonce,
        payload +
          revision +
          suffix +
          validity +
          (action === 'expire' || action === 'birth' ? '' : scope),
        gas,
        value,
        dynamic && paid ? { version: terms!.version, validBefore } : undefined,
      )
    }

    async function quoteHandover(request: Handover, displayedVersion?: number) {
      const { serial, action } = request
      const at = await head()
      let key: string
      try {
        key = address.toHex(request.target.trim())
      } catch {
        throw Error('TARGET')
      }
      if (key === zero || !Number.isSafeInteger(serial) || serial <= 0) throw Error('TARGET')
      const nonce = nonceId()
      const current = await readSnapshot(at)
      const terms = current.protocol?.rules
      const validBefore = Math.min(0xffffffff, current.block + 120)
      if (dynamic && action === 'offer' && displayedVersion !== terms?.version)
        throw Error('QUOTE_CHANGED')
      const escrow =
        dynamic && action !== 'offer'
          ? await escrowFor(at, serial, request.ticket)
          : (terms?.transfer ?? handoverFee)
      if (current.lifecycle) {
        checkModule(current.lifecycle, action === 'offer' || action === 'accept' ? 5 : 0)
        const safety = await protection(registry, at, serial)
        if (action === 'offer' && safety.change) throw Error('PROTECTION_PENDING')
        if (action === 'accept' && safety.ready !== null && current.lifecycle.height < safety.ready)
          throw Error('TRANSFER_DELAY')
      }
      const state = current.transfers
      let from = owner
      const ticket = action === 'offer' ? 0 : request.ticket
      if (action === 'offer') {
        const person = current.person
        if (current.pending.length) throw Error('PENDING')
        await assertReleased(registry, at, serial)
        if (!person || person.serial !== serial || key === owner || state.outgoing)
          throw Error('TARGET')
        if (Number(await query(registry, calls.BalanceOf + key.slice(2), at, 'u64')))
          throw Error('OCCUPIED')
      } else {
        const row =
          action === 'cancel' ? state.outgoing : state.incoming.find((o) => o.serial === serial)
        if (!row || row.serial !== serial || row.ticket !== ticket || row.target !== request.target)
          throw Error('STALE')
        from = address.toHex(row.from)
        if (action === 'accept' && current.person) throw Error('OCCUPIED')
      }
      const subject = from === owner ? current.person : await resident(at, from)
      if (subject?.serial !== serial) throw Error('STALE')
      const [, wood, ore] =
        from === owner
          ? [0, current.wood, current.ore]
          : ((await query(registry, calls.Inventory + from.slice(2), at, '(u64,u64,u64)')) as [
              number,
              number,
              number,
            ])
      const bundle = {
        name: subject.name,
        wood,
        ore,
        land: current.plots.filter((p) => p.owner === from).length,
        priority: current.plots.filter(
          (p) => p.sale && !p.owner && p.discoverer === from && p.until > current.block,
        ).length,
      }
      const payload =
        calls.Handover +
        encode('(u128,u8,u64,H256,u64)', [nonce, commands[action], serial, key, ticket]) +
        authority(subject.controllerVersion, terms?.version) +
        (dynamic ? encode('u32', validBefore) : '') +
        scope
      return {
        ...(await transaction(
          program,
          nonce,
          payload,
          48000000000,
          action === 'offer' ? escrow : 0n,
          dynamic && action === 'offer'
            ? {
                version: terms!.version,
                validBefore,
                validate: async (pin) => {
                  await assertReleased(registry, pin, serial)
                  return current.block
                },
              }
            : undefined,
        )),
        escrow: amount(escrow),
        share: amount(escrow / 2n) as string | undefined,
        target: varaAddress(key),
        from: varaAddress(from),
        bundle,
        action,
        serial,
        ticket,
      }
    }

    async function readProtection(serial: number, at?: string) {
      if (!v11 || !protocol) throw Error('UNSUPPORTED_DEPLOYMENT')
      objectKey(protocol.world, 'resident', serial)
      const block = at ?? (await head())
      const row = (await query(
        registry,
        ledger(registry).Controller + encode('u64', serial),
        block,
        'Option<(H256,u64)>',
      )) as [string, string | number] | null
      if (!row) throw Error('NOT_BORN')
      const safety = await protection(registry, block, serial)
      const offer = safety.ready === null ? undefined : (await handovers(block, row[0])).outgoing
      return { owner: row[0], version: BigInt(row[1]), ...safety, offer }
    }

    async function quoteProtection(request: ProtectionRequest) {
      if (!v11) throw Error('UNSUPPORTED_DEPLOYMENT')
      const { serial, action } = request
      const at = await head()
      const state = await lifecycle(registry, at)
      checkModule(state, action === 'propose' || action === 'confirm' ? 5 : 0)
      const info = await readProtection(serial, at)
      if (info.revision !== request.revision || info.version !== request.version)
        throw Error('STALE')
      let target = zero,
        delay = 0,
        ticket = 0
      if (action === 'propose') {
        if (owner !== info.owner || info.change || info.ready !== null)
          throw Error('TRANSFER_LOCKED')
        if (request.guardian !== null) {
          target = address.toHex(request.guardian)
          delay = request.delay
          if (
            target === owner ||
            (info.guard?.[0] === target && info.guard[1] === delay) ||
            target === zero ||
            !Number.isInteger(delay) ||
            delay < 1 ||
            delay > 300
          )
            throw Error('TARGET')
        } else if (!info.guard || request.delay !== 0) throw Error('TARGET')
      } else if (action === 'veto') {
        if (
          owner !== info.guard?.[0] ||
          info.ready === null ||
          info.offer?.ticket !== request.ticket ||
          !Number.isSafeInteger(request.ticket) ||
          request.ticket <= 0
        )
          throw Error('STALE')
        ticket = request.ticket
      } else {
        const change = info.change
        if (!change) throw Error('STALE')
        if (action === 'confirm') {
          target = change[0]
          delay = change[1]
          if (
            (target === zero ? info.owner : target) !== owner ||
            state.height < change[2] ||
            state.height >= change[3]
          )
            throw Error('STALE')
        } else if (action === 'cancel') {
          if (owner !== info.owner && owner !== info.guard?.[0]) throw Error('TARGET')
        } else if (action !== 'cleanup' || state.height < change[3]) throw Error('STALE')
      }
      const nonce = nonceId()
      const payload =
        ledger(registry).Protect +
        encode('(u128,u8,u64,(u64,u64),H256,u32,u64)', [
          nonce,
          guardActions[action],
          serial,
          [info.version, info.revision],
          target,
          delay,
          ticket,
        ])
      return {
        ...(await transaction(program, nonce, payload + scope, 48000000000, 0n)),
        serial,
        action,
        target,
        delay,
        ticket,
      }
    }

    async function transaction(
      endpoint: string,
      nonce: string,
      payload: string,
      gas: number,
      value: bigint,
      quote?: { version: number; validBefore: number; validate?: (at: string) => Promise<number> },
    ) {
      if (!player || player.genesis !== genesis || player.expiresAt <= Date.now())
        throw Error('SESSION')
      const tx = api.tx.gear!.sendMessage!(endpoint, payload, gas, value, true)
      const rate = api.consts.gearBank!.gasMultiplier!.toJSON() as { valuePerGas: number }
      const reserve =
        (await tx.paymentInfo(player.address)).partialFee.toBigInt() +
        BigInt(gas) * BigInt(rate.valuePerGas)
      const canPay =
        (await api.derive.balances.all(player.address)).availableBalance.toBigInt() >=
        value + reserve + BigInt(api.consts.balances!.existentialDeposit!.toString())
      let sent = false
      return {
        nonce,
        value: amount(value),
        reserve: amount(reserve),
        maximum: amount(value + reserve),
        canPay,
        async submit(
          wallet: WalletConnection,
          progress?: (state: 'submitted' | 'finalized') => void,
        ) {
          if (!canPay || sent || player.expiresAt <= Date.now()) throw Error('STALE')
          sent = true
          const at = await head()
          if (deploymentVersion >= 13) await verifyModules(registry, at, birthProgram, moduleCodes)
          if (quote) {
            await quote.validate?.(at)
            if (
              (await activeAt(at))?.rules.version !== quote.version ||
              (await lifecycle(registry, at)).height >= quote.validBefore
            )
              throw Error('QUOTE_CHANGED')
          }
          const { account, signer } = signingAccount(wallet, signers, owner)
          await finalize(endpoint, tx, account.address, signer, () => {
            submitted(nonce)
            progress?.('submitted')
          })
          progress?.('finalized')
          submitted(nonce)
          for (let retry = 0; retry < 8; retry++) {
            const result = await receipt(nonce)
            if (result) {
              if (
                result.state === 0 &&
                quote &&
                result.ruleVersion !== quote.version &&
                result.refund === amount(value)
              )
                throw Error('QUOTE_REFUND')
              // A combined message may arrive successfully even when registration fails.
              if (result.action === 24 && result.state === 0) return result
              if (result.state === 0 || result.state === 3) throw Error('REJECTED')
              return result
            }
            await new Promise((resolve) => setTimeout(resolve, 1500))
          }
          throw Error('RECEIPT_PENDING')
        },
      }
    }
    async function assetsHead() {
      if (!v11) throw Error('UNSUPPORTED_DEPLOYMENT')
      return head()
    }
    async function readLedger() {
      const at = await assetsHead()
      const [funds, resources] = await Promise.all([money(registry, at), supply(registry, at)])
      return { at, funds, resources }
    }
    async function readOrder(nonce: string, wallet = owner) {
      const at = await assetsHead()
      const key = address.toHex(wallet)
      return paymentOrder(registry, at, key, nonce)
    }
    async function readTitle(id: number) {
      const at = await assetsHead()
      const deed = await title(registry, at, id)
      if (!deed) return null
      const read = (n: number) => (n ? estateOrder(registry, at, n) : null)
      return { ...deed, at, job: await read(deed.order), building: await read(deed.fixture) }
    }
    async function retryPayment(
      nonce: string,
      index: number,
      wallet: WalletConnection,
      recipientOrder = owner,
    ) {
      if (!player || player.genesis !== genesis || player.expiresAt <= Date.now())
        throw Error('SESSION')
      if (deploymentVersion >= 13)
        await verifyModules(registry, await head(), birthProgram, moduleCodes)
      const order = await readOrder(nonce, recipientOrder)
      if (!order || order.payments[index]?.state !== 'due') throw Error('STALE')
      const { account, signer } = signingAccount(wallet, signers, owner)
      const payload =
        ledger(registry).RetryPayment + encode('(H256,u128,u8)', [order.wallet, nonce, index])
      const tx = api.tx.gear!.sendMessage!(program, payload, 48000000000, 0, true)
      await finalize(program, tx, account.address, signer, () => {})
      return readOrder(nonce, order.wallet)
    }
    async function quoteService(shown: Services, action: ServiceAction) {
      if (
        !player ||
        player.genesis !== genesis ||
        player.expiresAt <= Date.now() ||
        shown.actor !== owner
      )
        throw Error('SESSION')
      const until = shown.block + 120
      const expected = serviceCall(registry, shown, action, until)
      const check = async (at: string) => {
        await verifyModules(registry, at, birthProgram, moduleCodes)
        const fresh = await residentServices(
          registry,
          await readSnapshot(at),
          shown.workshop?.order?.serial,
        )
        if (
          fresh.actor !== shown.actor ||
          fresh.resident !== shown.resident ||
          fresh.version !== shown.version ||
          fresh.rules !== shown.rules ||
          fresh.block < shown.block ||
          fresh.block >= shown.block + 30 ||
          !actions(fresh).includes(action)
        )
          throw Error('QUOTE_CHANGED')
        const next = serviceCall(registry, fresh, action, until)
        if (
          next.payload !== expected.payload ||
          next.endpoint !== expected.endpoint ||
          next.value !== expected.value ||
          next.gas !== expected.gas
        )
          throw Error('QUOTE_CHANGED')
        return next
      }
      const { endpoint, payload, gas, value } = await check(await head())
      const tx = api.tx.gear!.sendMessage!(endpoint, payload, gas, value, true)
      const rate = api.consts.gearBank!.gasMultiplier!.toJSON() as { valuePerGas: number }
      const reserve =
        (await tx.paymentInfo(player.address)).partialFee.toBigInt() +
        BigInt(gas) * BigInt(rate.valuePerGas)
      const canPay =
        (await api.derive.balances.all(player.address)).availableBalance.toBigInt() >=
        value + reserve + BigInt(api.consts.balances!.existentialDeposit!.toString())
      let sent = false
      return {
        action,
        endpoint,
        until: action === 'reserve' ? until : undefined,
        maximum: amount(value + reserve),
        canPay,
        async submit(wallet: WalletConnection) {
          if (sent || !canPay || player.expiresAt <= Date.now()) throw Error('STALE')
          sent = true
          await check(await head())
          const { account, signer } = signingAccount(wallet, signers, owner)
          await finalize(endpoint, tx, account.address, signer, () => {})
        },
      }
    }
    return {
      ...neighborhood(registry, moduleCodes, player, signers, travel.position, snapshot, (at) =>
        verifyModules(registry, at, birthProgram, moduleCodes),
      ),
      services: (s: Awaited<ReturnType<typeof snapshot>>, lookup?: string) =>
        residentServices(registry, s, lookup),
      quoteService,
      modelCatalog: async () => namespace(registry, await head(), 1),
      modelPublication: async (model: number, revision: number) =>
        editionOf(registry, await head(), 1, model, revision),
      modelEdition: async (model: number) => typeAt(registry, await head(), 1, model),
      birthEdition: async (serial: number | bigint) => birthEdition(registry, await head(), serial),
      readLedger,
      readTitle,
      orderAt: (at: string, nonce: string) => paymentOrder(registry, at, owner, nonce),
      readOrder,
      retryPayment,
      snapshot,
      quoteTravel,
      conditions: (at: string, id: number) => conditionsAt(registry, at, id),
      finalizedHash: head,
      sky: (at: string, id: number) => skyAt(registry, at, id),
      weather: (at: string, id: number) => regionalWeather(registry, at, id),
      journey: travel.journey,
      exploration: travel.exploration,
      surface: (at: string, id: number) => surfaceAt(registry, at, id),
      quote,
      quoteHandover,
      readProtection,
      quoteProtection,
      receipt,
      resolveObject,
      canAct,
      close,
    }
  } catch (e) {
    close()
    throw e
  }
}
