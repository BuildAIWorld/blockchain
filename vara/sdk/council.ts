import { stringToHex, u8aToHex } from '@polkadot/util'
import { matchesLimit } from './councilLimits.js'
import { limitVersion } from './foundationLimits.js'
import { findReply, managementEffect } from './councilEffects.js'
import { transitionAt } from './councilFoundationPlan.js'
import type { Foundation } from './foundation.js'
import type { Registry } from './registry.js'
import { varaIdentity } from './identity.js'
import { account, multi } from './councilFinance.js'
import { plan, samePreview, parseValue } from './councilPlan.js'
import { connectCouncil, councilRead } from './councilRead.js'
import type { CouncilClient, Intent, Pin, Preview, Receipt, World } from './councilTypes.js'
import type { SubmittableExtrinsic } from '@polkadot/api/types'
import type { Signer } from '@polkadot/types/types'
export type * from './councilTypes.js'

type Account = { address: string; genesisHash?: string | null }
type Provider = {
  accounts: { get(): Promise<Account[]>; subscribe?(notify: (list: Account[]) => void): () => void }
  signer?: Signer
}
function extensions() {
  return (
    (globalThis as { injectedWeb3?: Record<string, { enable(name: string): Promise<Provider> }> })
      .injectedWeb3 ?? {}
  )
}
function origin() {
  const site = globalThis.location.origin
  if (!['http://127.0.0.1:5178', 'http://127.0.0.1:4178'].includes(site)) throw Error('LOCAL_ONLY')
  return site
}
function send(tx: SubmittableExtrinsic<'promise'>, queued: (hash: string) => void) {
  return new Promise<Receipt>((resolve, reject) => {
    let stop: (() => void) | undefined,
      done = false
    const end = () => {
      done = true
      clearTimeout(timer)
      stop?.()
    }
    const timer = setTimeout(() => {
      end()
      reject(Error('UNKNOWN_RESULT'))
    }, 120000)
    const hash = tx.hash.toHex()
    tx.send((result) => {
      if (done) return
      if (result.isError) {
        end()
        reject(Error('UNKNOWN_RESULT'))
        return
      }
      if (result.status.isReady || result.status.isInBlock) queued(hash)
      if (!result.status.isFinalized) return
      end()
      const events = result.events.map((e) => e.event)
      const failed =
        result.dispatchError ||
        events.some(
          (e) =>
            (e.section === 'utility' && e.method === 'BatchInterrupted') ||
            (e.section === 'multisig' &&
              e.method === 'MultisigExecuted' &&
              (e.data.at(-1) as unknown as { isErr: boolean }).isErr) ||
            (e.section === 'proxy' &&
              e.method === 'ProxyExecuted' &&
              (e.data[0] as unknown as { isErr: boolean }).isErr),
        )
      const message = events
        .find((e) => e.section === 'gear' && e.method === 'MessageQueued')
        ?.data[0]?.toHex()
      const partial = events.some((e) => e.section === 'multisig' && e.method === 'NewMultisig')
      resolve({
        block: result.status.asFinalized.toHex(),
        tx: hash,
        message,
        state: failed ? 'failed' : partial ? 'partial' : 'pending',
      })
    }).then(
      (unsubscribe) => {
        if (done) unsubscribe()
        else stop = unsubscribe
      },
      () => {
        end()
        reject(Error('UNKNOWN_RESULT'))
      },
    )
  })
}

async function confirm(
  client: CouncilReader,
  before: World,
  intent: Intent,
  preview: Preview,
  result: Receipt,
  reg: Registry,
  foundation?: Foundation,
) {
  if (result.state !== 'pending') return result
  const after = await client.snapshot()
  const g = after.governance
  const { action, id } = intent
  const receipt = (ok: boolean, seq?: number): Receipt => ({
    ...result,
    state: ok ? 'confirmed' : 'pending',
    id: seq,
  })
  const expected = JSON.parse(preview.authorization)
  const proof = expected.reply ? await findReply(reg, result, preview, after.native) : undefined
  if (expected.reply) {
    result = { ...result, program: proof?.program ?? 'unknown' }
    if (!proof) return result
    if (proof.program === 'rejected') return { ...result, state: 'failed' as const }
    if (foundation) {
      const effect = await managementEffect(foundation, before, after, preview, intent).catch(
        () => false,
      )
      if (effect !== undefined) return receipt(effect)
    }
  }
  if (result.message && g && before.governance) {
    if (action === 'appoint' || action === 'resign' || action === 'transferReview') {
      const change = g.changes.find(
        (c) =>
          c.id > before.governance!.latestChange &&
          (!proof?.id || c.id === proof.id) &&
          c.role === (action === 'transferReview' ? 1 : intent.role) &&
          c.from === preview.signer &&
          c.to === account(intent.target!) &&
          c.resign === (action === 'resign'),
      )
      return receipt(!!change, change?.id)
    }
    if (action === 'finish' || action === 'cancel') {
      const c = await client.change(after.hash, id!)
      return receipt(
        c?.result === (action === 'finish' ? 1 : 2) &&
          (action !== 'finish' ||
            g.offices.some(
              (o) => o.role === c.role && o.holder === c.to && o.epoch === c.epoch + 1,
            )),
        id,
      )
    }
    if (action === 'scheduleLimits' && foundation && intent.limits) {
      const row = await limitVersion(
        await foundation.snapshot(after.hash),
        intent.limits.parent + 1,
      )
      return receipt(matchesLimit(intent.limits, result.message, row))
    }
    if (action === 'proposeLimits') {
      const m = g.motions.find(
        (row) =>
          row.action === 4 &&
          row.digest === proof?.digest &&
          row.manifest === expected.evidence.manifest,
      )
      return receipt(!!m, m?.id)
    }
    if (action === 'grant' || action === 'revoke' || action === 'replaceWorkshop') {
      const m = g.motions.find(
        (row) =>
          row.id === before.governance!.latest + 1 &&
          row.action === (action === 'grant' ? 1 : action === 'revoke' ? 2 : 3) &&
          (!proof?.digest || row.digest === proof.digest) &&
          row.manifest === JSON.parse(preview.authorization).manifest &&
          g.latest === row.id,
      )
      return receipt(!!m, m?.id)
    }
    if (action === 'relay') return receipt(g.revoked ? !!g.stopped : !!g.activated)
    if (!id || !['execute', 'technical', 'joint', 'approve'].includes(action)) return result
    const m = await client.motion(after.hash, id!)
    if (!m) return result
    if (action === 'execute' && m.action === 4 && foundation && m.limits) {
      const row = await limitVersion(await foundation.snapshot(after.hash), m.limits.parent + 1)
      return receipt(!!m.executed && matchesLimit(m.limits, m.digest, row), id)
    }
    if (action === 'execute' && m.action === 3 && foundation)
      return receipt(
        !!m.executed &&
          (await transitionAt(await foundation.snapshot(after.hash)))?.[0] === m.digest,
        id,
      )
    if (action === 'execute')
      return receipt(!!m.executed && (m.action === 1 ? !!g.activated : !!g.stopped), id)
    return receipt(
      (action === 'approve' || m.technical === preview.signer) &&
        (action === 'technical' || m.approvals.includes(preview.signer)),
      id,
    )
  }
  const f = after.finance
  if (!f) return result
  const present = f.announcements.some((a) => a.hash === preview.digest)
  if (action === 'reject' || action === 'withdraw') return receipt(!present)
  if (!['pay', 'rotate', 'vetoGroup', 'removeVeto'].includes(action)) return result
  if (!intent.execute) return receipt(present)
  if (present) return result
  if (action === 'pay') {
    const proof = await client.inclusion(after.hash, result.block, result.tx)
    if (proof.signer !== preview.signer || proof.call !== preview.call) return result
    const rows = await client.transfers(result.block, proof.height)
    return receipt(
      rows.rows.some(
        (r) =>
          r.block === rows.end &&
          r.extrinsic === proof.index &&
          r.from === preview.target &&
          r.to === account(intent.target!) &&
          parseValue(r.value) === parseValue(intent.value!),
      ),
    )
  }
  if (action === 'removeVeto') return receipt(!f.groups.some((row) => row.proxy === 'CancelProxy'))
  return receipt(f.policy && f.groups.some((row) => row.delegate === multi(intent.members!)))
}

export async function open(source: Pin): Promise<CouncilClient> {
  const site = origin()
  const pin = structuredClone(source)
  const reg = await connectCouncil(pin)
  return councilSession(site, pin, reg, councilRead(reg, pin), plan)
}
type CouncilReader = Pick<
  CouncilClient,
  'snapshot' | 'order' | 'land' | 'transfers' | 'motion' | 'change' | 'inclusion'
>
export function councilSession(
  site: string,
  pin: Pin,
  reg: Awaited<ReturnType<typeof connectCouncil>>,
  reader: CouncilReader,
  plan: typeof import('./councilPlan.js').plan,
  foundation?: Foundation,
): CouncilClient {
  if (site !== origin()) throw Error('LOCAL_ONLY')
  let provider: Provider | undefined,
    unsubscribe: (() => void) | undefined,
    session: { address: string; expires?: number } | undefined
  let pending: { intent: Intent; preview: Preview } | undefined
  let revision = 0,
    connection = 0,
    closed = false,
    busy = false
  const reset = () => {
    revision++
    session = undefined
    pending = undefined
  }
  const stopWatching = reg.ws.on('disconnected', reset)
  const logout = () => {
    reset()
    connection++
    provider = undefined
    unsubscribe?.()
    unsubscribe = undefined
  }
  const compatible = (rows: Account[]) =>
    rows.filter((a) => !a.genesisHash || a.genesisHash === pin.network).map((a) => a.address)
  const available = async (ticket: number, address: string) => {
    const wallet = provider
    const rows = await wallet?.accounts.get()
    if (ticket !== revision) throw Error('SESSION')
    if (
      !wallet?.signer?.signPayload ||
      !rows ||
      !compatible(rows).includes(address) ||
      !reg.ws.isConnected ||
      site !== origin() ||
      closed
    ) {
      reset()
      throw Error('SESSION')
    }
  }
  const check = (ticket: number, address: string) => {
    if (
      ticket !== revision ||
      session?.address !== address ||
      (session.expires !== undefined && session.expires <= Date.now())
    )
      throw Error('SESSION')
  }
  return {
    ...reader,
    close() {
      closed = true
      stopWatching()
      logout()
      void reg.api.disconnect()
    },
    extensions: () => Object.keys(extensions()),
    async connect(name, notify) {
      logout()
      const version = connection
      const enabled = await extensions()[name]?.enable('My AI World Council DEV')
      if (!enabled?.signer?.signPayload) throw Error('SIGNING_UNAVAILABLE')
      const update = (list: Account[]) => {
        if (version !== connection || closed) return
        reset()
        notify(compatible(list))
      }
      const initial = await enabled.accounts.get()
      if (version !== connection || closed) return
      provider = enabled
      update(initial)
      unsubscribe = enabled.accounts.subscribe?.(update)
    },
    async selectAccount(address) {
      reset()
      const ticket = revision
      await available(ticket, address)
      if (ticket !== revision) throw Error('SESSION')
      const id = account(address)
      // Keep the extension's representation for signing. Selection is not proof of ownership.
      session = { address }
      return id
    },
    async login(address) {
      reset()
      const wallet = provider,
        ticket = revision
      if (!wallet?.signer?.signRaw) throw Error('SESSION')
      await available(ticket, address)
      if (ticket !== revision) throw Error('SESSION')
      const nonce = u8aToHex(crypto.getRandomValues(new Uint8Array(32)))
      const expires = Date.now() + 10 * 60 * 1000
      const message = [
        'My AI World Council DEV login only',
        site,
        pin.network,
        pin.root.origin,
        address,
        nonce,
        new Date(expires).toISOString(),
      ].join('\n')
      const { signature } = await wallet.signer.signRaw({
        address,
        type: 'bytes',
        data: stringToHex(message),
      })
      if (
        !(await varaIdentity(pin.network).verify(address, message, signature)) ||
        ticket !== revision ||
        Date.now() >= expires ||
        !compatible(await wallet.accounts.get()).includes(address)
      )
        throw Error('LOGIN')
      if (ticket !== revision) throw Error('SESSION')
      session = { address, expires }
      return { address: account(address), expires }
    },
    logout,
    async preview(input) {
      pending = undefined
      if (busy) throw Error('SESSION')
      const ticket = ++revision,
        address = session?.address
      if (!address) throw Error('SESSION')
      const intent = structuredClone(input)
      const { preview } = await plan(reg, pin, await reader.snapshot(), account(address), intent)
      await available(ticket, address)
      check(ticket, address)
      pending = { intent, preview }
      return structuredClone(preview)
    },
    async submit(input, queued) {
      const ticket = revision,
        address = session?.address,
        wallet = provider
      if (
        busy ||
        !pending ||
        !address ||
        !wallet?.signer ||
        JSON.stringify(input) !== JSON.stringify(pending.preview)
      )
        throw Error('STALE')
      const { intent, preview } = pending
      pending = undefined
      busy = true
      try {
        const prepare = async () => {
          const snapshot = await reader.snapshot()
          const current = await plan(reg, pin, snapshot, account(address), intent)
          if (!samePreview(preview, current.preview, snapshot.native)) throw Error('STALE')
          await available(ticket, address)
          return { snapshot, tx: current.tx }
        }
        const { tx } = await prepare()
        check(ticket, address)
        await tx.signAsync(address, { signer: wallet.signer, era: 16 })
        const { snapshot } = await prepare()
        if (
          tx.method.hash.toHex() !== preview.call ||
          account(tx.signer.toString()) !== preview.signer
        )
          throw Error('STALE')
        check(ticket, address)
        const result = await send(tx, queued)
        return await confirm(reader, snapshot, intent, preview, result, reg, foundation).catch(
          () => result,
        )
      } finally {
        busy = false
      }
    },
  }
}
