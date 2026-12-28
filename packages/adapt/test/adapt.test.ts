import assert from 'node:assert/strict'
import { test } from 'node:test'
import { openAdapter, platformAdapter, Reader, selectAdapter } from '@plumb/adapt'
import { CORPUS, GROUND_TRUTH, HeldOutLeakError } from '@plumb/corpus'

test('the open adapter needs no network and is deterministic', async () => {
  const real = globalThis.fetch
  globalThis.fetch = () => { throw new Error('the network was used') }
  try {
    const a = await openAdapter.propose(CORPUS, GROUND_TRUTH)
    const b = await openAdapter.propose(CORPUS, GROUND_TRUTH)
    assert.equal(a.artefact.id, b.artefact.id)
    assert.equal(a.fallback, null)
    assert.ok(a.artefact.training.correctInTraining / a.artefact.training.questions > 0.7)
  } finally { globalThis.fetch = real }
})
test('confidence never falls as the match gets stronger', async () => {
  const { artefact } = await openAdapter.propose(CORPUS, GROUND_TRUTH)
  artefact.calibration.reduce((p, c) => { assert.ok(c.confidence >= p); return c.confidence }, 0)
  assert.ok(new Reader(artefact).read('zzz qqq xxx', 'en').sure === false)
})
test('adaptation refuses a corpus that contains held-out questions', async () => {
  const held = GROUND_TRUTH.find((i) => i.split === 'heldout')!
  const leaky = { ...CORPUS, questions: [...CORPUS.questions, { id: 'x', docId: 'nin-cost', lang: 'en' as const, text: held.question.en }] }
  await assert.rejects(openAdapter.propose(leaky, GROUND_TRUTH), HeldOutLeakError)
})
test('credentials choose the platform, and a platform failure falls back with its reason', async () => {
  assert.equal(selectAdapter({}).name, 'open')
  const failing = selectAdapter({ ADAPTION_API_KEY: 'fixture' }, { fetchImpl: async () => new Response('no', { status: 503 }) })
  assert.equal(failing.name, 'platform')
  const c = await failing.propose(CORPUS, GROUND_TRUTH)
  assert.equal(c.artefact.adapter, 'open')
  assert.match(c.fallback!.reason, /POST \/datasets answered with HTTP 503/)
})
test('the platform path runs end to end against the documented contract', async () => {
  const seen: string[] = []
  const fetchImpl = (async (url: string, init?: RequestInit) => {
    const path = String(url).replace('https://api.test/v1', '')
    seen.push(`${init?.method ?? 'GET'} ${path}`)
    const json = (b: unknown) => new Response(JSON.stringify(b), { status: 200 })
    if (path === '/datasets') return json({ dataset_id: 'd1', upload_instructions: { url: 'https://upload.test/x', method: 'PUT', s3_key: 'k' } })
    if (path.endsWith('/status')) return json({ status: 'succeeded', row_count: 5 })
    if (path.startsWith('/autoscientist')) return json({ id: 'r1', status: 'succeeded', best_win_rate: 0.7 })
    if (path.includes('/download')) return new Response(JSON.stringify({ prompt: 'What does it cost to sign up for a NIN?', completion: 'INVENTED', doc_id: 'nin-cost', lang: 'en' }))
    return json({})
  }) as unknown as typeof fetch
  const c = await platformAdapter({ apiKey: 'fixture', baseUrl: 'https://api.test/v1', fetchImpl, pollMs: 1 }).propose(CORPUS, GROUND_TRUTH)
  assert.equal(c.fallback, null)
  assert.equal(c.artefact.adapter, 'platform')
  assert.ok(seen.includes('POST /datasets/d1/adapt') && seen.includes('POST /autoscientist'))
  assert.ok(!JSON.stringify(c.artefact.documents).includes('INVENTED'), 'generated text must never become a statement')
})
