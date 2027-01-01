import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Snapshot } from '../sdk/foundation.js'
import { signatures } from '../sdk/councilExplorerAbi.js'
import { compareRules } from '../sdk/councilRules.js'

const hash = (n: number) => '0x' + String(n).repeat(64)
const row = (v: number) => [
  v, v === 1 ? 0 : v * 100, hash(v === 1 ? 0 : v), hash(v === 1 ? 0 : v),
  ['1', v === 2 ? '0' : '1000000000000', '1', '1', '10'],
  [10000, v === 2 ? 5000 : 0, 0, 0, 10000],
  [200, 8, 600, 5, v === 2 ? 120 : 150, 4, 8],
]
function fixture() {
  const state = { gear: 275, active: 2, next: 300 as number | null }
  const override = new Map<string, unknown>()
  const calls: string[] = []
  const frame = {
    at: hash(8),
    encode: (_: string, id: number) => String(id),
    async read(role: number, key: string, type: string, args = '') {
      if (key === 'Rounds.Status') assert.equal(type, signatures[key][1])
      const id = [role, key, args].join('/')
      calls.push(id)
      if (override.has(id)) {
        const value = override.get(id)
        if (value instanceof Error) throw value
        return value
      }
      if (key === 'Rounds.Status') return [state.gear]
      if (key === 'Conversation.Windows') return [5, 150]
      if (key === 'Settlement.RuleStatus') return [row(state.active), state.next]
      if (key === 'Settlement.RuleByVersion') return row(Number(args))
      throw Error(key)
    },
  } as unknown as Snapshot
  return { calls, override, state, read: (id = 3) => compareRules(frame, id) }
}

test('comparison retains zeroes and one base unit and separates early speech changes', async () => {
  const { read } = fixture()
  const result = await read()
  assert.equal(result.at, hash(8))
  assert.equal(result.state, 'waiting')
  assert.equal(result.gear, 275)
  assert.equal(result.target?.prices[0], '0.000000000001')
  assert.deepEqual(result.changes, [
    { group: 'prices', index: 1, before: '0', after: '1' },
    { group: 'burns', index: 1, before: 5000, after: 0 },
    { group: 'windows', index: 4, before: 120, after: 150 },
  ])
  assert.equal(result.ledgers[0]?.current?.windows[4], 120)
  assert.deepEqual(result.actualSpeech, [5, 150])
})
test('reaching the height alone never proves activation', async () => {
  const { read, state, override } = fixture()
  state.gear = 300
  assert.equal((await read()).state, 'checking')
  state.active = 3
  state.next = null
  assert.equal((await read()).state, 'active')
  assert.equal((await read(2)).state, 'historical')
  override.set('3/Settlement.RuleStatus/', [row(2), 300])
  assert.equal((await read()).state, 'conflict')
})
test('a failed ledger or invalid record cannot be outvoted', async () => {
  const { read, override } = fixture()
  for (const bad of [null, row(2), [], new Error('unavailable'), [...row(3).slice(0,6), [0]]]) {
    override.set('5/Settlement.RuleByVersion/3', bad)
    const result = await read()
    assert.equal(result.state, 'missing')
    assert.equal(result.target, null)
    assert.equal(result.changes, null)
    assert.deepEqual(result.ledgers.map((r) => r.target?.version), [3, undefined, 3])
  }
})
test('mismatched identities, terms and heights never merge', async () => {
  const { read, override } = fixture()
  for (const [i, value] of [[1, 301], [2, hash(6)], [3, hash(7)], [5, [0,0,0,0,0]]] as const) {
    const record: unknown[] = row(3)
    record[i] = value
    override.set('4/Settlement.RuleByVersion/3', record)
    const result = await read()
    assert.equal(result.state, 'conflict')
    assert.equal(result.target, null)
  }
  override.clear()
  override.set('4/Settlement.RuleStatus/', [row(2), 301])
  assert.equal((await read()).state, 'conflict')
})
test('missing speech and prior history leave an agreed target intact', async () => {
  const { read, override, calls } = fixture()
  override.set('6/Conversation.Windows/', new Error('offline'))
  override.set('4/Settlement.RuleByVersion/2', null)
  const result = await read()
  assert.equal(result.actualSpeech, null)
  assert.equal(result.previous, null)
  assert.equal(result.changes, null)
  assert.equal(result.state, 'waiting')
  assert.equal((await read(1)).previous, null)
  assert.ok(!calls.some((name) => name.endsWith('ByVersion/0')))
})
test('invalid version or height never falls back to another snapshot', async () => {
  const { calls, read, override } = fixture()
  for (const id of [0, -1, 1.5, NaN, 2 ** 32]) await assert.rejects(read(id), /RULE_VERSION/)
  assert.equal(calls.length, 0)
  override.set('4/Rounds.Status/0', [-1])
  await assert.rejects(read(), /WORLD_RULES/)
})
