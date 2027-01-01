import { limitVersion } from './foundationLimits.js'
import { foundationServices } from './foundationServices.js'
// DEV browser entry. Keep the game-facing data model independent of call routing.
import type { WalletConnection, PlayerSession } from '@myaiworld/protocol'
import type { Signer } from '@polkadot/types/types'
import { address } from './address.js'
import { u8aToHex } from '@polkadot/util'
import {
  openFoundation,
  type FoundationPin,
  type Connection,
  type Foundation,
} from './foundation.js'
import { connectReader } from './transactions.js'
import { checkout } from './foundationPay.js'
import { frames, publicViews } from './foundationViews.js'
import { randomBirthplace, type Viewport } from './foundationTiles.js'
import { mapReader, paymentAt, protectionAt } from './foundationMap.js'
import { orderAt } from './foundationReceipt.js'
import { residentAt } from './foundationRead.js'
import { gameQuote } from './foundationActions.js'
import { offerAt, rulesAt } from './foundationRules.js'
import { amount } from './registry.js'
import { varaAddress } from './identity.js'
import { VARA_LOCAL } from './config.js'
import type {
  GenesisClient,
  GenesisSnapshot,
  Handover,
  ProtectionRequest,
  Action,
} from './genesis.js'
import type { Appearance } from './birth.js'

const zero = '0x' + '00'.repeat(32)
const nonce = () => BigInt(u8aToHex(crypto.getRandomValues(new Uint8Array(16))))
const handovers = { offer: 7, accept: 8, cancel: 9, decline: 10 } as const
const guardActions = {
  propose: 11,
  confirm: 12,
  cancel: 13,
  veto: 14,
  cleanup: 15,
} as const
type WalletMap = WeakMap<WalletConnection, Signer>
function requireCurrent(value: unknown): asserts value {
  if (!value) throw Error('QUOTE_CHANGED')
}
export async function connectGame(
  pin: FoundationPin & { first: string },
  genesis: string,
  player: PlayerSession | undefined,
  signers: WalletMap,
) {
  requireCurrent(genesis === VARA_LOCAL && (!player || player.genesis === genesis))
  const reader = await connectReader(player ?? { network: 'vara', genesis }, pin.registry)
  try {
    if ((await reader.registry.api.rpc.chain.getBlockHash(1)).toHex() !== pin.first)
      throw Error('DEV_CHAIN')
    const client = await openFoundation(reader.registry, pin)
    let closed = false
    const connection = {
      ...reader.registry,
      first: pin.first,
      async revalidate() {
        if (closed || !reader.registry.api.isConnected) throw Error('STALE')
        if ((await reader.registry.api.rpc.chain.getBlockHash(1)).toHex() !== pin.first)
          throw Error('DEV_CHAIN')
        await openFoundation(reader.registry, pin)
        if (closed) throw Error('STALE')
      },
    }
    return {
      ...gameClient(client, connection, player, signers),
      close() {
        closed = true
        reader.close()
      },
    }
  } catch (error) {
    reader.close()
    throw error
  }
}

export function gameClient(
  client: Foundation,
  connection: Connection,
  player: PlayerSession | undefined,
  signers: WalletMap,
) {
  const { owner } = connection
  if (player && (!player.address || address.toHex(player.address) !== owner))
    throw Error('WALLET_MISMATCH')
  requireCurrent(owner === client.owner)
  // Slot 10 is an optional treasury. Without it the manifest routes proceeds to the project.
  const required = client.charter ? 10 : 7
  if (
    client.peers.length !== 11 ||
    client.peers.slice(0, 10).some((address, role) => (address === zero) !== role >= required)
  )
    throw Error('WORLD_BINDING')
  const read = mapReader(client)
  const { get, next } = frames(client)
  const { payment, estimate, recent } = checkout(client, connection, player, signers)
  let currentView: Viewport | undefined
  const snapshot = async (view = currentView) => {
    currentView = view
    return read(await next(), recent(), view)
  }
  const views = publicViews(client, get)
  async function receipt(n: string, at?: string) {
    const snap = at ? get(at) : await next()
    const key = recent()
    if (key?.nonce === BigInt(n)) return paymentAt(snap, key)
    const rows = (
      await Promise.all(
        ([3, 4, 5] as const).map((role) => paymentAt(snap, { role, nonce: BigInt(n) })),
      )
    ).filter(Boolean)
    if (rows.length > 1) throw Error('AMBIGUOUS_LEDGER')
    return rows[0]
  }
  async function quoteTravel(
    displayed: Pick<GenesisSnapshot, 'person' | 'position' | 'protocol' | 'round'> & { block?: number },
    route: readonly number[],
    fare: bigint,
    selection: readonly number[] = [],
    mode?: 'buy',
  ) {
    const now = await snapshot()
    const { person, position } = now
    const { rules } = now.protocol
    requireCurrent(
      person &&
        position &&
        !now.transfers.outgoing &&
        displayed.person?.serial === person.serial &&
        displayed.person.controllerVersion === person.controllerVersion &&
        position.id === displayed.position?.id &&
        position.revision === displayed.position.revision &&
        route[0] === position.id &&
        displayed.protocol?.world === now.protocol.world &&
        displayed.protocol.rules.version === rules.version &&
        displayed.protocol.rules.travel === rules.travel,
    )
    const path = [...route],
      targets = [...selection],
      validBefore = now.block + 120
    if (mode === 'buy') {
      requireCurrent(
        rules.buy !== undefined &&
          displayed.protocol.rules.buy === rules.buy &&
          displayed.protocol.rules.limits?.current.version === rules.limits.current.version &&
          targets.length <= rules.batch,
      )
      const priority = Array<number>(Math.ceil(targets.length / 8)).fill(0)
      targets.forEach((id, i) => {
        const p = now.plots.find((row) => row.id === id)
        requireCurrent(p && !p.owner && (now.block >= p.until || p.discoverer === owner))
        if (displayed.block !== undefined)
          requireCurrent(displayed.block < p.until === now.block < p.until)
        if (now.block < p.until) priority[i >> 3] = priority[i >> 3]! | (1 << (i % 8))
      })
      const tx = await payment(
        {
          kind: 'buy',
          nonce: nonce(),
          until: validBefore,
          token: person.serial,
          epoch: person.controllerVersion,
          path,
          revision: BigInt(position.revision),
          ids: targets,
          priority,
          fare,
        },
        rules,
      )
      return {
        ...tx,
        path,
        targets,
        origin: position,
        fare: amount(fare),
        deposit: amount(BigInt(targets.length) * rules.buy),
        validBefore,
      }
    }
    const price = targets.length ? rules.explore : 0n
    requireCurrent(price !== undefined)
    if (targets.length)
      requireCurrent(
        displayed.protocol.rules.explore === price &&
          displayed.protocol.rules.limits?.round.version === rules.limits.round.version &&
          displayed.protocol.rules.limits.entriesUsed === rules.limits.entriesUsed &&
          displayed.protocol.rules.limits.playersUsed === rules.limits.playersUsed &&
          targets.length <= now.surveyAvailable &&
          !now.pending.length &&
          now.round === displayed.round &&
          (!now.deadline || now.block < now.deadline),
      )
    const tx = await payment(
      {
        kind: 'travel',
        nonce: nonce(),
        until: validBefore,
        token: person.serial,
        epoch: person.controllerVersion,
        path,
        revision: BigInt(position.revision),
        targets,
        round: now.round,
        fare,
      },
      rules,
    )
    return {
      ...tx,
      path,
      targets,
      origin: position,
      fare: amount(fare),
      deposit: amount(BigInt(targets.length) * price),
      validBefore,
    }
  }
  async function quote(
    action: Action,
    ids: number[],
    round: number,
    profile?: Appearance,
    displayed?: Pick<GenesisSnapshot, 'protocol' | 'block'>,
  ) {
    const now = await snapshot()
    if (action === 'birth' || action === 'buy' || action === 'explore') requireCurrent(displayed)
    if (displayed)
      requireCurrent(
        displayed.protocol?.world === now.protocol.world &&
          displayed.protocol.rules.version === now.protocol.rules.version &&
          (action !== 'birth' || displayed.protocol.rules.birth === now.protocol.rules.birth) &&
          (action !== 'explore' ||
            displayed.protocol.rules.explore === now.protocol.rules.explore) &&
          (action !== 'buy' || displayed.protocol.rules.buy === now.protocol.rules.buy),
      )
    const n = nonce(),
      until = now.block + 120
    if (action === 'expire') return payment({ kind: 'expire', nonce: n, round })
    const tile = now.plots.find((p) => p.id === ids[0])
    if (action === 'birth') {
      requireCurrent(!now.person && !now.transfers.minted && tile && ids.length === 1 && profile)
      return payment(
        {
          kind: 'birth',
          nonce: n,
          tile: tile.id,
          name: profile.name,
          model: profile.model,
          gender: profile.gender,
          until,
          edition: profile.edition ? [profile.edition.revision, profile.edition.digest] : undefined,
        },
        now.protocol.rules,
      )
    }
    const person = now.person
    requireCurrent(person && now.position && !now.transfers.outgoing)
    if (action === 'explore') return quoteTravel({ ...now, round }, [now.position.id], 0n, ids)
    const common = {
      nonce: n,
      token: person.serial,
      epoch: person.controllerVersion,
      until,
    }
    if (action === 'buy') {
      return quoteTravel(
        { ...now, block: displayed?.block ?? now.block },
        [now.position.id],
        0n,
        ids,
        'buy',
      )
    }
    requireCurrent(tile && ids.length === 1)
    const revision = BigInt(tile.revision)
    if (action === 'prepare') return payment({ ...common, kind: 'prepare', id: tile.id, revision })
    return payment({
      ...common,
      kind: 'harvest',
      id: tile.id,
      resource: action === 'wood' ? 0 : 1,
      remaining: tile[action],
      count: 1,
      revision,
    })
  }
  async function quoteHandover(req: Handover, displayedVersion?: number) {
    const now = await read(await next(), recent(), 'all')
    if (req.action === 'offer' || displayedVersion !== undefined)
      requireCurrent(displayedVersion === now.protocol.rules.version)
    const { serial, action } = req,
      target = address.toHex(req.target)
    const subject = await residentAt(get(now.at), serial)
    requireCurrent(subject && target !== zero)
    const from = subject.controller[0]
    if (action === 'offer') {
      requireCurrent(
        from === owner &&
          from !== target &&
          !now.transfers.outgoing &&
          !now.pending.length &&
          !now.protection?.change,
      )
      requireCurrent(
        !Number(await get(now.at).read(3, 'Residents.TokenOf', 'u64', target.slice(2))),
      )
    } else {
      const offer =
        action === 'cancel'
          ? now.transfers.outgoing
          : now.transfers.incoming.find((o) => o.serial === serial)
      requireCurrent(
        offer?.serial === serial &&
          offer.ticket === req.ticket &&
          offer.target === varaAddress(target),
      )
      if (action === 'accept') requireCurrent(!now.person)
    }
    const ticket = action === 'offer' ? 0 : req.ticket
    const deposit =
      action === 'offer' ? undefined : await offerAt(get(now.at), serial, BigInt(ticket))
    const tx = await payment(
      {
        kind: 'handover',
        escrow: deposit?.escrow,
        offerVersion: deposit?.version,
        nonce: nonce(),
        token: serial,
        epoch: BigInt(subject.controller[1]),
        action: handovers[action],
        ticket: BigInt(ticket),
        target,
        until: now.block + 120,
      },
      now.protocol.rules,
    )
    const bundle = {
      name: subject.birth[3][5],
      wood: Number(subject.inventory[1]),
      ore: Number(subject.inventory[2]),
      land: now.plots.filter((p) => p.ownerSerial === serial).length,
      priority: now.plots.filter(
        (p) => !p.owner && p.discovererSerial === serial && p.until > now.block,
      ).length,
    }
    return {
      ...tx,
      action,
      serial,
      ticket,
      bundle,
      escrow: amount(deposit?.escrow ?? now.protocol.rules.transfer),
      share: deposit ? deposit.share : now.handoverShare,
      target: varaAddress(target),
      from: varaAddress(from),
    }
  }
  async function readProtection(serial: number, at?: string) {
    const snap = at ? get(at) : await next()
    const subject = await residentAt(snap, serial)
    if (!subject) throw Error('NOT_BORN')
    const info = await protectionAt(snap, serial)
    const who = subject.controller[0]
    const [, , row] = (await snap.read(
      3,
      'Residents.Handovers',
      '(u64,bool,Option<(u64,H256,H256,u64,u32)>,Vec<(u64,H256,H256,u64,u32)>,u32)',
      who.slice(2),
    )) as [number, boolean, [number, string, string, number, number] | null, unknown, number]
    const offer = row
      ? {
          serial: row[0],
          from: varaAddress(row[1]),
          target: varaAddress(row[2]),
          ticket: row[3],
          expires: row[4],
        }
      : undefined
    return {
      owner: who,
      version: BigInt(subject.controller[1]),
      ...info,
      offer,
    }
  }
  async function quoteProtection(request: ProtectionRequest) {
    const { serial, action } = request
    const now = await snapshot()
    const info = await readProtection(serial, now.at)
    requireCurrent(request.version === info.version && request.revision === info.revision)
    let target = zero,
      delay = 0,
      ticket = 0
    if (request.action === 'propose') {
      requireCurrent(owner === info.owner && !info.change && info.ready === null)
      if (request.guardian !== null) {
        target = address.toHex(request.guardian)
        delay = request.delay
        requireCurrent(
          target !== owner &&
            target !== zero &&
            delay > 0 &&
            delay <= 300 &&
            !(info.guard?.[0] === target && info.guard[1] === delay),
        )
      } else requireCurrent(info.guard && request.delay === 0)
    } else if (request.action === 'veto') {
      requireCurrent(
        owner === info.guard?.[0] && info.ready !== null && info.offer?.ticket === request.ticket,
      )
      ticket = request.ticket
    } else {
      const change = info.change
      requireCurrent(change)
      if (action === 'confirm') {
        target = change[0]
        delay = change[1]
        requireCurrent(
          (target === zero ? info.owner : target) === owner &&
            now.block >= change[2] &&
            now.block < change[3],
        )
      } else if (action === 'cancel')
        requireCurrent(owner === info.owner || owner === info.guard?.[0])
      else requireCurrent(now.block >= change[3])
    }
    const tx = await payment({
      kind: 'protect',
      nonce: nonce(),
      token: serial,
      action: guardActions[action],
      epoch: info.version,
      revision: info.revision,
      target,
      delay,
      ticket: BigInt(ticket),
    })
    return { ...tx, serial, action, target, delay, ticket }
  }
  async function quoteSpeech(
    s: Parameters<GenesisClient['quoteSpeech']>[0],
    plot: number,
    text: string,
  ) {
    requireCurrent(
      s.person?.controllerVersion &&
        s.position?.id === plot &&
        s.owner === owner &&
        !s.transfers.outgoing,
    )
    const { serial, controllerVersion: epoch } = s.person
    const revision = s.position.revision
    const [last] = (await get(s.at).read(
      6,
      'Conversation.Rate',
      '(u64,u32)',
      client.encode('u64', serial),
    )) as [number, number]
    const { rules } = await rulesAt(get(s.at))
    requireCurrent(rules.speechProofTtl)
    const until = s.block + Math.min(90, rules.speechProofTtl)
    const tx = await estimate((snap) =>
      gameQuote(
        client,
        snap,
        {
          kind: 'say',
          token: serial,
          epoch,
          id: plot,
          revision: BigInt(revision),
          previous: BigInt(last),
          text,
          until,
        },
        rules,
      ),
    )
    return { ...tx, until, plot, text, serial, revision, epoch, last }
  }
  return {
    ...views,
    async resumePurchase(n: string) {
      const key = { role: 5 as const, nonce: BigInt(n) }
      return estimate(async (snap) => {
        const receipt = await paymentAt(snap, key)
        requireCurrent(receipt?.action === 2 && receipt.state === 1)
        if (receipt.releaseAt) {
          const [now] = (await snap.read(
            4,
            'Rounds.Status',
            '(u32,u32,u32,u64,u128,Vec<(i32,i32)>,Option<(u32,Vec<(i32,i32)>,u128)>)',
            snap.encode('u64', 0),
          )) as [number, ...unknown[]]
          requireCurrent(now >= receipt.releaseAt)
        }
        return {
          ...client.target(
            5,
            receipt.releaseAt ? 'Recovery.Close' : 'Operations.ResumePurchase',
            snap.encode('(H256,u128)', [owner, key.nonce]),
          ),
          value: 0n,
        }
      })
    },
    ...foundationServices(client, connection, get, read, estimate),
    snapshot,
    randomBirthplace: async (exclude?: number) => randomBirthplace(await next(), exclude),
    quote,
    quoteTravel,
    quoteHandover,
    readProtection,
    quoteProtection,
    quoteSpeech,
    receipt,
    limitVersion: (at: string, id: number) => limitVersion(get(at), id),
    finalizedHash: async () => (await next()).at,
    orderAt: (at: string, n: string) =>
      orderAt(
        connection,
        get(at),
        owner,
        n,
        recent()?.nonce === BigInt(n) ? recent()?.role : undefined,
      ),
  } satisfies Partial<Omit<GenesisClient, 'snapshot' | 'services' | 'quote' | 'quoteTravel'>> & {
    randomBirthplace: (exclude?: number) => Promise<number>
    snapshot: (view?: Viewport) => Promise<GenesisSnapshot>
    services: (map: GenesisSnapshot, lookup?: string) => ReturnType<GenesisClient['services']>
    quote: (...args: Parameters<typeof quote>) => ReturnType<GenesisClient['quote']>
    quoteTravel: (...args: Parameters<typeof quoteTravel>) => ReturnType<GenesisClient['quoteTravel']>
    resumePurchase: unknown
    limitVersion: unknown
  }
}
