import { decodeAddress } from '@polkadot/util-crypto'
import { u8aToHex } from '@polkadot/util'
import type { PlayerSession, WalletConnection } from '@myaiworld/protocol'
import type { Signer } from '@polkadot/types/types'
import { varaAddress } from './identity.js'
import { interfaces, objectKey, objectKinds, pageV9, readProtocol, receiptV9 } from './protocol.js'
import { isBirthplace, validBirth, encodedName, type Appearance } from './birth.js'
import { genesisHeaders } from './genesisHeaders.js'
import {
  deploymentVersion,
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
export type GenesisClient = Awaited<ReturnType<typeof openGenesis>>
export type GenesisSnapshot = Awaited<ReturnType<GenesisClient['snapshot']>>
export async function openGenesis(
  genesis: string,
  player: PlayerSession | undefined,
  signers: WeakMap<WalletConnection, Signer>,
) {
  const { calls, birth: birthHeaders } = interfaces(deploymentVersion)
  const { registry, head, close } = await connectReader(
    player ?? { network: 'vara', genesis },
    program,
  )
  const { api, owner } = registry
  try {
    const opened = await head()
    const protocol =
      deploymentVersion === 9 ? await readProtocol(registry, opened, worldOrigin) : undefined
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
      BigInt(fee) !== unit / 100n ||
      BigInt(price) !== unit ||
      centers.length !== 12 ||
      new Set(centers).size !== centers.length
    )
      throw Error('CONFIG')
    const encode = (type: string, data: unknown) =>
      u8aToHex(api.createType(type, data).toU8a()).slice(2)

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
      BigInt(birthFee) !== unit ||
      handoverFee !== unit ||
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
    function authority(epoch: bigint | undefined) {
      if (!protocol) return ''
      if (!epoch) throw Error('CONTROLLER_VERSION')
      return encode('(u64,u32)', [epoch, protocol.rules.version])
    }
    async function resolveObject(kind: keyof typeof objectKinds, id: number | bigint) {
      if (!protocol) throw Error('UNSUPPORTED_DEPLOYMENT')
      const canonical = objectKey(protocol.world, kind, id)
      const row = (await query(
        registry,
        genesisHeaders.ObjectId + encode('(u8,u64)', [objectKinds[kind], id]),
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
      if (!protocol) throw Error('UNSUPPORTED_DEPLOYMENT')
      if (
        owner === zero ||
        !Object.hasOwn(commands, action) ||
        version < 1n ||
        version >= 1n << 64n
      )
        return false
      objectKey(protocol.world, 'resident', serial)
      return (
        (await query(
          registry,
          genesisHeaders.CanAct +
            encode('(H256,(u8,u64),(u64,u32),u8)', [
              owner,
              [objectKinds.resident, serial],
              [version, protocol.rules.version],
              commands[action],
            ]),
          await head(),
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
      if (protocol) {
        const controller = (await query(
          registry,
          genesisHeaders.Controller + encode('u64', token),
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

    async function handovers(at: string) {
      const [revision, minted, current, rows, ttl] = (await query(
        registry,
        calls.Handovers + owner.slice(2),
        at,
        '(u64,bool,Option<(u64,H256,H256,u64,u32)>,Vec<(u64,H256,H256,u64,u32)>,u32)',
      )) as [number, boolean, Offer | null, Offer[], number]
      if (protocol && ttl !== protocol.rules.ttl) throw Error('RULE_VERSION')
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
    async function snapshot() {
      return readSnapshot(await head())
    }
    async function readSnapshot(at: string) {
      const [block, round, deadline, count, burn, sales, pending, last] = (await query(
        registry,
        calls.Status + owner.slice(2),
        at,
        '(u32,u32,u32,u64,u128,u64,Vec<u64>,Option<(u32,Vec<u64>,u128)>)',
      )) as Status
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
      const [person, transfers] = await Promise.all([resident(at), handovers(at)])
      const version = [count, sales, harvests, prepared, active, transfers.revision].join('/')
      if (cache?.version !== version) cache = { version, plots: await load(at, count) }
      return {
        protocol,
        person,
        transfers,
        population,
        originPopulation,
        birthFee: amount(BigInt(birthFee)),
        handoverFee: amount(handoverFee),
        handoverShare: amount(handoverFee / 2n),
        birthShare: amount(BigInt(birthFee) / 2n),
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
        priority,
        window,
        batch,
        developer,
        block,
        round,
        deadline,
        plots: cache.plots,
        burn: amount(BigInt(burn)),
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
        ruleVersion,
        round,
        ids,
        paid: amount(BigInt(paid)),
        refund: amount(BigInt(refund)),
      }
    }
    async function quote(action: Action, ids: number[], round: number, profile?: Appearance) {
      if (!player || player.genesis !== genesis || player.expiresAt <= Date.now())
        throw Error('SESSION')
      if (
        action !== 'expire' &&
        (!ids.length || ids.length > batch || new Set(ids).size !== ids.length)
      )
        throw Error('SELECTION')
      const endpoint = action === 'birth' ? birthProgram : program
      let token = 0
      let epoch: bigint | undefined
      if (action !== 'expire') {
        const at = await head()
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
            !validBirth(profile)
          )
            throw Error('BIRTH')
        } else if (!registered) throw Error('NOT_BORN')
      }
      const resource = action === 'wood' || action === 'ore' ? action : undefined
      const remaining = resource ? cache?.plots.find((p) => p.id === ids[0])?.[resource] : undefined
      if (resource && (!remaining || ids.length !== 1)) throw Error('NO_RESOURCE')
      const nonce = nonceId()
      if (action === 'prepare' && ids.length !== 1) throw Error('SELECTION')
      const payload =
        action === 'birth' && profile
          ? birthHeaders.Born +
            encode('(u128,u64)', [nonce, ids[0]]) +
            encodedName(profile.name) +
            encode('(u32,u8)', [profile.model, profile.gender])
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
          ? BigInt(action === 'buy' ? price : fee) * BigInt(ids.length)
          : action === 'birth'
            ? BigInt(birthFee)
            : 0n
      const gas = action === 'birth' ? 65000000000 : 48000000000
      const suffix =
        action === 'expire' || !protocol
          ? ''
          : action === 'birth'
            ? encode('u32', protocol.rules.version)
            : authority(epoch)
      return transaction(endpoint, nonce, payload + suffix, gas, value)
    }

    async function quoteHandover(request: Handover) {
      const { serial, action } = request
      const at = await head()
      let key: string
      try {
        key = u8aToHex(decodeAddress(varaAddress(request.target.trim())))
      } catch {
        throw Error('TARGET')
      }
      if (key === zero || !Number.isSafeInteger(serial) || serial <= 0) throw Error('TARGET')
      const nonce = nonceId()
      const current = await readSnapshot(at)
      const state = current.transfers
      let from = owner
      const ticket = action === 'offer' ? 0 : request.ticket
      if (action === 'offer') {
        const person = current.person
        if (current.pending.length) throw Error('PENDING')
        if (!person || person.serial !== serial || key === owner || state.outgoing)
          throw Error('TARGET')
        if (Number(await query(registry, calls.BalanceOf + key.slice(2), at, 'u64')))
          throw Error('OCCUPIED')
      } else {
        const row =
          action === 'cancel' ? state.outgoing : state.incoming.find((o) => o.serial === serial)
        if (!row || row.serial !== serial || row.ticket !== ticket || row.target !== request.target)
          throw Error('STALE')
        from = u8aToHex(decodeAddress(row.from))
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
        authority(subject.controllerVersion)
      return {
        ...(await transaction(
          program,
          nonce,
          payload,
          48000000000,
          action === 'offer' ? handoverFee : 0n,
        )),
        target: varaAddress(key),
        from: varaAddress(from),
        bundle,
        action,
        serial,
        ticket,
      }
    }

    async function transaction(
      endpoint: string,
      nonce: string,
      payload: string,
      gas: number,
      value: bigint,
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
        canPay,
        async submit(
          wallet: WalletConnection,
          progress?: (state: 'submitted' | 'finalized') => void,
        ) {
          if (!canPay || sent || player.expiresAt <= Date.now()) throw Error('STALE')
          sent = true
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
              if (result.state === 0 || result.state === 3) throw Error('REJECTED')
              return result
            }
            await new Promise((resolve) => setTimeout(resolve, 1500))
          }
          throw Error('RECEIPT_PENDING')
        },
      }
    }
    return { snapshot, quote, quoteHandover, receipt, resolveObject, canAct, close }
  } catch (e) {
    close()
    throw e
  }
}
