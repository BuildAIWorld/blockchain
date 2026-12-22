// Isolated DEV only. Keep all original sections byte-identical except the export list.
import assert from 'node:assert/strict'
import { blake2AsHex } from '@polkadot/util-crypto'
import { deployedCode } from '../dist/foundationHeaders.js'

// Offline replay never trusts a replacement code ID supplied by a trace.
const trialIds = new Map([
  [3, '0x2c182b5f164d1d7ef1d27651bdc2cffe213f9b9259675cb7b2e9e436380f4f60'],
  [4, '0xb75534222d747f31fabaf483ffc7403f3dee781ae00a4c96ac06a25e48478999'],
])
export const trialCode = deployedCode.map((p, i) =>
  trialIds.has(i) ? { ...p, bytes: p.bytes + 19, codeId: trialIds.get(i) } : p,
)

export function checkStackMetadata(uploads) {
  assert.equal(uploads.length, trialCode.length)
  for (const [i, row] of uploads.entries()) {
    assert.equal(row.codeId, trialCode[i].codeId)
    assert.equal(row.bytes, trialCode[i].bytes)
    assert.equal(row.meta.stackEnd, trialIds.has(i) ? 1 : null)
    assert(row.instrumented > 0 && row.instrumented * 4 <= row.limit * 3)
  }
}

const stackName = '__gear_stack_end'
export function exportStack(input) {
  const wasm = Buffer.from(input)
  const exports = WebAssembly.Module.exports(new WebAssembly.Module(wasm))
  assert(!exports.some((e) => e.name === stackName))
  const name = Buffer.from(stackName)
  const entry = Buffer.concat([Buffer.from([name.length]), name, Buffer.from([3, 0])])
  let start = 8
  while (start < wasm.length && wasm[start] !== 7) {
    let length = 0
    start++
    for (let shift = 0; ; shift += 7) {
      assert(shift <= 28 && start < wasm.length)
      const byte = wasm[start++]
      length += (byte & 127) * 2 ** shift
      if (!(byte & 128)) break
    }
    start += length
  }
  // Both pinned modules use single-byte length and count in the export section.
  assert.equal(wasm[start], 7)
  const end = start + 2 + wasm[start + 1]
  assert(wasm[start + 1] + entry.length < 128 && exports.length < 127)
  assert.equal(wasm[start + 2], exports.length)
  wasm[start + 1] += entry.length
  wasm[start + 2]++
  const code = Buffer.concat([wasm.subarray(0, end), entry, wasm.subarray(end)])
  assert.deepEqual(WebAssembly.Module.exports(new WebAssembly.Module(code)), [
    ...exports,
    { name: stackName, kind: 'global' },
  ])
  return code
}

export function checkLayout(pointer, segments) {
  assert.equal(pointer, 65536)
  assert(segments.length > 0)
  for (const { offset, passive } of segments)
    assert(!passive && Number.isInteger(offset) && offset >= pointer)
}

export async function stackPrograms(builds) {
  const { default: binaryen } = await import('binaryen')
  const result = new Map(builds)
  for (const i of [3, 4]) {
    const p = builds.get(i)
    assert.equal(blake2AsHex(p.code), deployedCode[i].codeId)
    const m = binaryen.readBinary(p.code)
    try {
      const global = binaryen.getGlobalInfo(m.getGlobalByIndex(0))
      assert(global.mutable && global.type === binaryen.i32 && !global.module)
      const init = binaryen.getExpressionInfo(global.init)
      assert.equal(init.id, binaryen.ConstId)
      checkLayout(
        init.value,
        Array.from({ length: m.getNumDataSegments() }, (_, n) =>
          m.getDataSegmentInfo(m.getDataSegmentByIndex(n)),
        ),
      )
    } finally {
      m.dispose()
    }
    const code = exportStack(p.code)
    assert(code.length <= 220000)
    assert.equal(blake2AsHex(code), trialIds.get(i))
    result.set(i, { ...p, code, bytes: code.length, codeId: blake2AsHex(code), stackProbe: true })
  }
  return result
}
