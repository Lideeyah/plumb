import assert from 'node:assert/strict'
import { test } from 'node:test'
import { MemoryBackend, Store } from '@plumb/store'

test('records are ordered, idempotent by id, and an edited history is detected', async () => {
  const backend = new MemoryBackend()
  const store = new Store(backend)
  await Promise.all([1, 2, 3].map((n) => store.append('request', { n })))
  await store.append('request', { n: 9 }, { id: 'same' })
  await store.append('request', { n: 10 }, { id: 'same' })
  assert.deepEqual(store.all().map((r) => r.seq), [1, 2, 3, 4])
  assert.deepEqual(await store.verifyChain(), { ok: true })
  const edited = store.all().map((r) => (r.seq === 2 ? { ...r, body: { n: 99 } } : r))
  const check = await new Store(new MemoryBackend(edited)).verifyChain()
  assert.equal(check.ok, false)
  assert.equal(check.brokenAt, edited[1]!.id)
})
