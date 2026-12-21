import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkGridManifest, surfaceAt, locate } from '../sdk/surface.js'
import type { Registry } from '../sdk/registry.js'

test('grid and surface access pin scope and reject older worlds before RPC', async () => {
  const manifest: Parameters<typeof checkGridManifest>[0] = [
    ['chain', 'world'],
    1,
    -524288,
    524287,
    64,
    1024,
    0,
  ]
  checkGridManifest(manifest, 'chain', 'world')
  for (const i of [1, 2, 3, 4, 5, 6] as const) {
    const bad = structuredClone(manifest)
    bad[i]++
    assert.throws(() => checkGridManifest(bad, 'chain', 'world'), /WORLD_GRID/)
  }
  assert.throws(() => checkGridManifest(manifest, 'other', 'world'), /WORLD_GRID/)
  assert.throws(() => checkGridManifest(manifest, 'chain', 'other'), /WORLD_GRID/)
  for (const read of [surfaceAt, locate]) {
    await assert.rejects(read({ deployment: 18 } as Registry, 'at', 0), /UNSUPPORTED_DEPLOYMENT/)
    await assert.rejects(
      read({ deployment: 19, root: {} } as Registry, 'at', 65536 + 2 ** 39 + 2 ** 19),
      /NON_CANONICAL/,
    )
  }
})
