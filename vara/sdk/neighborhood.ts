import type { PlayerSession, WalletConnection } from '@myaiworld/protocol'
import type { Signer } from '@polkadot/types/types'
import { stringToU8a, u8aToHex } from '@polkadot/util'
import { messageHeaders as chat } from './messageHeaders.js'
import { gameEndpoint } from './gameEndpoint.js'
import { neighborhoodHeaders as h } from './neighborhoodHeaders.js'
import { genesisHeaders as legacy } from './genesisHeaders.js'
import { amount, query, type Registry } from './registry.js'
import { finalize, signingAccount } from './transactions.js'
import { worldPoint } from './worldGrid.js'

export const neighborhoodCode = '0x175705cfc76ec075e2eec0509981d91978a23817842a2e573f68febe16f71fe3'
export const messageCode = '0xa94d05647b6d54cb281f58f11608640a2b6b3dac40894ca26343b12976e77960'

export async function verifyMessage(reg: Registry, at: string, message: string) {
  if (!/^0x[0-9a-f]{64}$/.test(message) || message === reg.program || BigInt(message) === 0n)
    throw Error('MESSAGE_ADDRESS')
  const chain = await reg.api.at(at)
  const stored = (await chain.query.gearProgram!.programStorage!(message)).toJSON() as {
    active?: { codeId: string; state?: { initialized: null } }
  } | null
  if (stored?.active?.codeId !== messageCode || stored.active.state?.initialized !== null)
    throw Error('MESSAGE_CODE')
  if ((await query({ ...reg, program: message }, chat.Binding, at, 'H256')) !== reg.program)
    throw Error('MESSAGE_WORLD')
}
export type Neighbor = {
  serial: number
  id: number
  revision: number
  updated: number
  name: string
  model: number
  gender: number
}
export type PublicLine = {
  seq: number
  plot: number
  serial: number
  epoch: bigint
  revision: number
  timestamp: number
  block: number
  text: string
}
type State = {
  at: string
  block: number
  population: number
  owner?: string
  person?: { serial: number; controllerVersion?: bigint }
  position?: { id: number; revision: number }
  transfers: { outgoing?: unknown }
}
type Row = [number, number, number, number, string, number, number]
type Page = [number, number, Row[]]

export function cleanLine(text: string) {
  if (
    !text.trim() ||
    stringToU8a(text).length > 180 ||
    /[\p{Cc}\p{Cs}\u202a-\u202e\u2066-\u2069]/u.test(text)
  )
    throw Error('INVALID_TEXT')
  return text
}
export function region(id: number) {
  const { x, z } = worldPoint(id)
  return [Math.floor(x / 64), Math.floor(z / 64)] as const
}

export function neighborhood(
  reg: Registry,
  codes: readonly string[],
  player: PlayerSession | undefined,
  signers: WeakMap<WalletConnection, Signer>,
  position: (
    at: string,
    serial: number,
  ) => Promise<{ id: number; revision: number; updated: number }>,
  current: () => Promise<State>,
  verify: (at: string) => Promise<unknown>,
  message = gameEndpoint.message,
) {
  const { owner, api } = reg
  const indexed = codes[0] === neighborhoodCode
  const social = indexed && !!message
  if (gameEndpoint.social && !social) throw Error('SOCIAL_CODE')
  const encode = (type: string, val: unknown) =>
    u8aToHex(api.createType(type, val).toU8a()).slice(2)
  const view = (at: string, method: string, data: string, type: string) =>
    query(reg, method + data, at, type, 0, 10)
  const speechRate = async (at: string, serial: number) => {
    if (!message) throw Error('MESSAGE_ADDRESS')
    await verifyMessage(reg, at, message)
    return (await query(
      { ...reg, program: message },
      chat.Rate + encode('u64', serial),
      at,
      '(u64,u32)',
    )) as [number, number]
  }
  const old = new Map<number, Neighbor>()
  let cursor = 0
  const zones = new Map<string, { version: number; local: number; rows: Neighbor[] }>()
  // Pre-extension ledgers have no regional index. Refresh a bounded slice per head.
  async function people(s: State, plots: number[]) {
    if (!s.population) return []
    if (!indexed) {
      const count = Math.min(s.population, old.size ? 4 : 16)
      await Promise.all(
        Array.from({ length: count }, async () => {
          const serial = 1 + (cursor++ % s.population)
          const prior = old.get(serial)
          const location = await position(s.at, serial)
          if (prior) {
            old.set(serial, { ...prior, ...location })
            return
          }
          const row = (await query(
            reg,
            legacy.TokenMetadata + encode('u64', serial),
            s.at,
            'Option<(H256,H256,H256,(u64,u64,u32,u64,H256,Text,u32,u8))>',
          )) as [
            string,
            string,
            string,
            [number, number, number, number, string, string, number, number],
          ]
          if (row?.[3][0] !== serial) throw Error('RESIDENT_METADATA')
          const [, , , , , name, model, gender] = row[3]
          old.set(serial, { serial, ...location, name, model, gender })
        }),
      )
      return [...old.values()]
    }
    const version = (await view(s.at, h.Activity, '', 'u64')) as number
    if (!Number.isSafeInteger(version) || version < s.population) throw Error('ACTIVITY')
    const wanted = new Map<string, ReturnType<typeof region>>()
    for (const id of plots) {
      const zone = region(id)
      wanted.set(String(zone), zone)
    }
    const all: Neighbor[] = []
    for (const [key, [x, z]] of wanted) {
      const cached = zones.get(key)
      if (cached?.version === version) {
        all.push(...cached.rows)
        continue
      }
      const rows: Neighbor[] = []
      let count = 0,
        after = 0,
        local = 0
      do {
        const [v, size, page] = (await view(
          s.at,
          h.District,
          encode('(i32,i32,u64)', [x, z, after]),
          '(u64,u64,Vec<(u64,u64,u64,u32,Text,u32,u8)>)',
        )) as Page
        if (
          !Number.isSafeInteger(v) ||
          v > version ||
          (after && (v !== local || size !== count)) ||
          !Number.isSafeInteger(size) ||
          size > s.population ||
          size < 0 ||
          page.length > 32 ||
          (!page.length && size > rows.length)
        )
          throw Error('DISTRICT')
        local = v
        count = size
        if (!after && cached?.local === v && cached.rows.length === size) {
          rows.push(...cached.rows)
          break
        }
        for (const [serial, id, revision, updated, name, model, gender] of page) {
          if (
            !Number.isSafeInteger(serial) ||
            serial <= after ||
            serial > s.population ||
            String(region(id)) !== key ||
            updated > s.block
          )
            throw Error('RESIDENT_POSITION')
          rows.push({ serial, id, revision, updated, name, model, gender })
          after = serial
        }
      } while (rows.length < count)
      if (rows.length !== count) throw Error('DISTRICT_SIZE')
      zones.set(key, { version, local, rows })
      all.push(...rows)
    }
    return all
  }
  async function messages(at: string, plot: number, before = 0): Promise<PublicLine[]> {
    if (!social || !message) return []
    await verifyMessage(reg, at, message)
    const rows = (await query(
      { ...reg, program: message },
      chat.Messages + encode('(u64,u64)', [plot, before]),
      at,
      'Vec<(u64,u64,u64,u64,u64,u32,u64,Text)>',
    )) as [number, number, number, string | number, number, number, number, string][]
    if (rows.length > 8) throw Error('PAGE')
    return rows.map(([seq, id, serial, epoch, revision, block, timestamp, text]) => {
      if (
        id !== plot ||
        !Number.isSafeInteger(timestamp) ||
        timestamp <= 0 ||
        timestamp > 8640000000000000 ||
        !Number.isSafeInteger(seq) ||
        seq <= 0 ||
        (before && seq >= before)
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
  async function quoteSpeech(s: State, plot: number, text: string) {
    const id = s.person?.serial,
      epoch = s.person?.controllerVersion,
      revision = s.position?.revision
    if (
      !social ||
      !message ||
      !player ||
      !id ||
      !epoch ||
      s.position?.id !== plot ||
      s.owner !== owner ||
      s.transfers.outgoing
    )
      throw Error('DENIED')
    cleanLine(text)
    const [last, time] = await speechRate(s.at, id)
    if (last && s.block < time + 5) throw Error('COOLDOWN')
    const until = s.block + 60
    const payload =
      chat.Say +
      encode('(u64,u64,u64,u64,u64,u32,Bytes)', [
        id,
        epoch,
        plot,
        revision,
        last,
        until,
        u8aToHex(stringToU8a(text)),
      ])
    const check = async () => {
      const next = await current()
      if (
        player.expiresAt <= Date.now() ||
        next.block >= until ||
        next.block < s.block ||
        next.person?.serial !== id ||
        next.person.controllerVersion !== epoch ||
        next.position?.id !== plot ||
        next.position.revision !== revision ||
        next.transfers.outgoing ||
        (await speechRate(next.at, id))[0] !== last
      )
        throw Error('STALE')
      await verify(next.at)
      const proof = (await view(
        next.at,
        h.Presence,
        encode('(H256,u64,u64,u64,u64)', [owner, id, epoch, plot, revision]),
        'Option<(u32,u64)>',
      )) as [number, number] | null
      if (!proof || proof[0] !== next.block) throw Error('DENIED')
    }
    await check()
    const estimate = await reg.ws.send<{ min_limit: number }>('gear_calculateGasForHandle', [
      owner,
      message,
      payload,
      0,
      true,
    ])
    const gas = Math.ceil(estimate.min_limit * 1.35)
    if (!Number.isSafeInteger(gas) || gas <= 0 || gas > 50000000000) throw Error('GAS')
    const tx = api.tx.gear!.sendMessage!(message, payload, gas, 0, true)
    const rate = api.consts.gearBank!.gasMultiplier!.toJSON() as { valuePerGas: number }
    const reserve =
      (await tx.paymentInfo(player.address)).partialFee.toBigInt() +
      BigInt(gas) * BigInt(rate.valuePerGas)
    const canPay =
      (await api.derive.balances.all(player.address)).availableBalance.toBigInt() >=
      reserve + BigInt(api.consts.balances!.existentialDeposit!.toString())
    let sent = false
    return {
      maximum: amount(reserve),
      canPay,
      until,
      plot,
      text,
      serial: id,
      revision,
      epoch,
      last,
      async submit(wallet: WalletConnection, onSent: () => void = () => {}) {
        if (sent || !canPay) throw Error('STALE')
        sent = true
        await check()
        const { account, signer } = signingAccount(wallet, signers, owner)
        await finalize(message, tx, account.address, signer, onSent)
      },
    }
  }
  return { social, people, messages, quoteSpeech }
}
