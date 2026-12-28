import { mapAbi } from './foundationTiles.js'
import { blake2AsHex, createKeyMulti } from '@polkadot/util-crypto'
import { address } from './address.js'
import { stringToU8a, u8aToHex } from '@polkadot/util'
import type { Registry } from './registry.js'
import { amount } from './registry.js'
import type { Pin, Finance, Transfer } from './councilTypes.js'
import { emptyAddress } from './lifecycle.js'

export function account(value: string) {
  const key = address.toHex(value)
  if (key === emptyAddress) throw Error('ACCOUNT')
  return key
}

export function multi(members: string[]) {
  const keys = members.map(account)
  if (keys.length !== 3 || new Set(keys).size !== 3) throw Error('MEMBERS')
  return u8aToHex(createKeyMulti(keys, 2))
}

export function verifyPure(reg: Registry, pin: Pin) {
  const { creator, block, index, pure } = pin.control
  const type = reg.api.tx.proxy!.createPure!.meta.args[0]!.type.toString()
  const bytes = reg.api.createType('([u8;16],AccountId32,u32,u32,' + type + ',u16)', [
    stringToU8a('modlpy/proxy____'),
    creator,
    block,
    index,
    'Any',
    0,
  ])
  if (pure !== pin.root.project || blake2AsHex(bytes.toU8a()) !== pure) throw Error('PURE')
}

type View = Awaited<ReturnType<Registry['api']['at']>>
type Key = { toHex(): string }
type ProxyRow = { delegate: Key; proxyType: string; delay: number }
type Announcement = { real: Key; callHash: Key; height: number }
export async function records(view: View, delegate: string) {
  const [announcements, approvals] = await Promise.all([
    view.query.proxy!.announcements!(delegate),
    view.query.multisig!.multisigs!.entries(delegate),
  ])
  return {
    notices: (announcements as unknown as [Announcement[]])[0],
    approvals: approvals.map(([key, value]) => {
      const row = (value as unknown as { unwrap(): { approvals: Key[] } }).unwrap()
      return {
        group: delegate,
        hash: key.args[1]!.toHex(),
        signers: row.approvals.map((a) => a.toHex()),
      }
    }),
  }
}

export async function finance(view: View, pin: Pin): Promise<Finance> {
  const { pure, creator } = pin.control ?? { pure: pin.root.project, creator: null }
  const [accountInfo, proxy] = await Promise.all([
    view.query.system!.account!(pure),
    view.query.proxy!.proxies!(pure),
  ])
  const { data } = accountInfo.toJSON() as unknown as {
    data: Record<'free' | 'frozen' | 'reserved', string>
  }
  const free = BigInt(data.free),
    frozen = BigInt(data.frozen),
    reserved = BigInt(data.reserved)
  const locked = frozen > reserved ? frozen - reserved : 0n
  const rows = (proxy as unknown as [ProxyRow[]])[0]
  // Only a vacant-committee charter with the original single delegate qualifies.
  const solo =
    pin.deployment === 23 ||
    (pin.deployment === mapAbi &&
      pin.abi === mapAbi &&
      !pin.groups &&
      pin.root.charter?.founder === creator &&
      pin.root.charter.committee.length === 2 &&
      pin.root.charter.committee.every((seat) => seat === emptyAddress))
  const groups = rows.map((row) => {
    const delegate = row.delegate.toHex()
    const members =
      pin.groups?.find((list) => multi(list) === delegate)?.map(account) ??
      (delegate === creator && solo ? [creator] : [])
    return {
      delegate,
      members,
      threshold: members.length === 3 ? 2 : members.length === 1 ? 1 : undefined,
      proxy: String(row.proxyType),
      delay: Number(row.delay),
    }
  })
  const financial = groups.filter((g) => g.proxy === 'Any' && g.delay === 30)
  const veto = groups.filter((g) => g.proxy === 'CancelProxy' && g.delay === 0)
  const policy =
    !!pin.control &&
    financial.length === 1 &&
    veto.length <= 1 &&
    groups.length === financial.length + veto.length &&
    groups.every((g) => g.members.length) &&
    (!veto.length ||
      (veto[0]!.members.length === 3 &&
        !veto[0]!.members.some((a) => financial[0]!.members.includes(a))))
  const history = await Promise.all(
    groups.map(async ({ delegate }) => ({ delegate, ...(await records(view, delegate)) })),
  )
  return {
    free: amount(free),
    frozen: amount(frozen),
    reserved: amount(reserved),
    spendable: amount(free > locked ? free - locked : 0n),
    groups,
    policy,
    announcements: history.flatMap(({ delegate, notices }) =>
      notices
        .filter((n) => n.real.toHex() === pure)
        .map((n) => ({
          delegate,
          hash: n.callHash.toHex(),
          height: Number(n.height),
          ready: Number(n.height) + groups.find((g) => g.delegate === delegate)!.delay,
        })),
    ),
    approvals: history.flatMap((r) => r.approvals),
  }
}

export async function transfers(reg: Registry, pin: Pin, at: string, end: number) {
  const { api } = reg
  const max = (await api.rpc.chain.getHeader(at)).number.toNumber()
  if (!Number.isSafeInteger(end) || end < 1 || end > max) throw Error('RANGE')
  const from = Math.max(1, end - 11)
  const gaps: number[] = []
  const rows: Transfer[] = []
  for (let block = end; block >= from; block--) {
    try {
      const hash = await api.rpc.chain.getBlockHash(block)
      const events = await api.query.system!.events!.at(hash)
      const records = events as unknown as {
        phase: { isApplyExtrinsic: boolean; asApplyExtrinsic: { toNumber(): number } }
        event: { section: string; method: string; data: [Key, Key, { toBigInt(): bigint }] }
      }[]
      records.forEach(({ event, phase }, index) => {
        if (event.section !== 'balances' || event.method !== 'Transfer') return
        const [a, b, n] = event.data
        if (a.toHex() === pin.root.project || b.toHex() === pin.root.project)
          rows.push({
            extrinsic: phase.isApplyExtrinsic ? phase.asApplyExtrinsic.toNumber() : null,
            block,
            index,
            from: a.toHex(),
            to: b.toHex(),
            value: amount(n.toBigInt()),
          })
      })
    } catch {
      gaps.push(block)
    }
  }
  return { from, end, rows, gaps }
}
