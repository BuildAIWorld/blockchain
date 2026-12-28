// Finalized program page payloads. This is neither logical record size nor disk usage.
import { readFileSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { onDev } from './chain.mjs'
import { inspectActivity } from './activity-deploy.mjs'

const files = process.argv.slice(2)
assert(files.length)
await onDev(async (ctx) => {
  const { api } = ctx
  const { journal } = await inspectActivity(ctx)
  const { peers } = journal
  for (const [index, file] of files.entries()) {
    assert(file.endsWith('-chain.jsonl'))
    const prefix = file.slice(0, -'chain.jsonl'.length)
    const data = readFileSync(file, 'utf8').trim().split('\n').map(JSON.parse)
    assert.equal(data[0].world, journal.pin.root.origin)
    for (const { label, hash } of [
      ...(index ? [] : [{ label: 'installed', hash: journal.at }]),
      ...data.filter((x) => x.kind === 'snapshot'),
    ]) {
      const out = prefix + 'pages-' + label + '.json'
      try {
        assert.equal(JSON.parse(readFileSync(out)).hash, hash)
        continue
      } catch (e) {
        if (e.code !== 'ENOENT') throw e
      }
      const view = await api.at(hash)
      const pages = []
      for (const role of [3, 4, 5]) {
        const ledger = await view.query.gearProgram.programStorage(peers[role])
        const active = ledger.toJSON().active
        assert.equal(active.codeId, journal.codes[role])
        const chunks = await view.query.gearProgram.memoryPages.entries(
          peers[role],
          active.memoryInfix,
        )
        const entries = chunks.map(([k, v]) => [
          k.args[2].toNumber(),
          v.unwrap().encodedLength,
          createHash('sha256').update(v.unwrap().toU8a()).digest('hex'),
        ])
        pages.push({ role, active, entries, bytes: entries.reduce((n, e) => n + e[1], 0) })
      }
      const h = (await view.query.gear.blockNumber()).toNumber()
      const rules = await inspectRule(view)
      writeFileSync(out, JSON.stringify({ label, h, hash, pages, rules }) + '\n', { flag: 'wx' })
      console.log(
        label,
        h,
        pages.map((p) => p.bytes),
      )
    }
  }
  async function inspectRule(view) {
    const s = api.consts.gear.schedule.toJSON().limits
    return { codeLen: s.codeLen, runtime: view.runtimeVersion.specVersion.toNumber() }
  }
})
