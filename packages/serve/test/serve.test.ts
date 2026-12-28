import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { test } from 'node:test'
import { ProviderError, SpendGuard, type Provider, type ResultFile } from '@plumb/bench'
import { CORPUS, GROUND_TRUTH, LANGS } from '@plumb/corpus'
import { answerKey, LEAD_FLOOR, PlumbError, Runtime } from '@plumb/serve'
import { MemoryBackend, Store, type Backend, type StoredRecord } from '@plumb/store'

const wrong = 'It costs 3,000 naira.'
function provider(text: string | Error): Provider & { calls: number } {
  const p = {
    id: 'fixture', label: 'Fixture', model: 'fixture', price: { inputPerM: 1, outputPerM: 1, source: '' }, billed: false, minIntervalMs: 0, calls: 0,
    async complete() { p.calls++; if (text instanceof Error) throw text; return { text, model: 'fixture', tokensIn: 40, tokensOut: 10, latencyMs: 3 } },
  }
  return p
}
const general = {
  runId: 'fixture', items: GROUND_TRUTH.filter((i) => i.split !== 'train').flatMap((i) => LANGS.map((lang) => ({ itemId: i.id, lang, answer: '', correct: false, tokensIn: 40, tokensOut: 10, latencyMs: 1, costUsd: 5e-5 }))),
} as unknown as ResultFile
const make = (p: Provider, guard?: SpendGuard, backend: Backend = new MemoryBackend()) => new Runtime({ store: new Store(backend), corpus: CORPUS, items: GROUND_TRUTH, general, provider: p, seed: 7, ...(guard ? { guard } : {}) })
const Q = 'How much is a police character certificate in Lagos?'
const admitInput = { sourceName: 'Fixture', sourceUrl: 'https://example.org/fee', statement: 'A police character certificate costs ₦5,150.', mustContain: '₦5,150', checkQuestion: 'What is the fee for the police character certificate?' }

test('asking twice with one key returns one record and one call', async () => {
  const p = provider(wrong), r = make(p)
  const a = await r.ask({ question: Q, lang: 'en', key: 'k' })
  const b = await r.ask({ question: `  ${Q} `, lang: 'en', key: 'k' })
  assert.equal(a.id, b.id)
  assert.equal(p.calls, 1)
  assert.equal(r.traffic().total, 1)
})
test('failures are structured and recorded, and the spend stop holds', async () => {
  const r = make(provider(new ProviderError('UNREACHABLE', 'down')))
  const a = await r.ask({ question: Q, lang: 'en', key: 'k' })
  assert.equal(a.body.outcome, 'failed')
  assert.equal(a.body.error!.code, 'GENERAL_UNREACHABLE')
  assert.ok(a.body.error!.nextAction.length > 10)
  const p = provider(wrong)
  const s = await make(p, new SpendGuard(5, 5)).ask({ question: Q, lang: 'en', key: 'k' })
  assert.equal(s.body.error!.code, 'SPEND_CEILING')
  assert.equal(p.calls, 0)
  await assert.rejects(r.ask({ question: ' ', lang: 'en', key: 'k' }), (e: PlumbError) => e.code === 'EMPTY_QUESTION')
})
test('the closest statement is offered only when it is near enough to be about the question', async () => {
  const r = make(provider(wrong)); await r.adapt()
  const far = GROUND_TRUTH.find((i) => i.id === 'legal-aid-line')!, near = GROUND_TRUTH.find((i) => i.id === 'nysc-callup-fee')!
  for (const lang of LANGS) assert.equal(r.closest(far.question[lang], lang), null, `${lang} offered an unrelated statement`)
  assert.ok(r.closest(far.question.en, 'en', 0)!.confidence < LEAD_FLOOR, 'something was nearest, and it was held back')
  assert.equal(r.closest(near.question.yo, 'yo')!.document.id, near.id)
})
test('the loop closes: wrong answer, correction, review, adaptation, gate, changed answer', async () => {
  const r = make(provider(wrong))
  await r.adapt()
  const first = await r.ask({ question: Q, lang: 'en', key: '1' })
  assert.equal(first.body.route, 'general')
  assert.equal(first.body.answer, wrong)
  const c = await r.correct({ requestId: first.id, proposed: 'It costs ₦5,150.' })
  assert.equal(r.correctionState(c.id), 'waiting')

  const idle = await r.adapt()
  assert.equal(idle.gate.body.verdict, 'failed', 'an unreviewed correction must change nothing')
  assert.ok(!idle.run.body.correctionIds.includes(c.id))

  await assert.rejects(r.admit(c.id, { ...admitInput, sourceUrl: '' }), (e: PlumbError) => e.code === 'SOURCE_NEEDED')
  await assert.rejects(r.admit(c.id, { ...admitInput, checkQuestion: Q }), (e: PlumbError) => e.code === 'CHECK_QUESTION_SAME')
  await r.admit(c.id, admitInput)
  assert.equal(r.correctionState(c.id), 'admitted')
  const { run, gate } = await r.adapt()
  assert.equal(gate.body.verdict, 'passed', gate.body.reasons.join())
  assert.deepEqual(run.body.correctionIds, [c.id])
  assert.equal(r.correctionState(c.id), 'in use')
  const second = await r.ask({ question: Q, lang: 'en', key: '2' })
  assert.equal(second.body.route, 'adapted')
  assert.match(second.body.answer, /5,150/)
  assert.deepEqual(await r.store.verifyChain(), { ok: true })
})
/** The same two methods the browser store has, over a file that several runtimes can open. */
class SqliteBackend implements Backend {
  private db: DatabaseSync
  constructor(path: string) {
    this.db = new DatabaseSync(path)
    this.db.exec('CREATE TABLE IF NOT EXISTS records (seq INTEGER PRIMARY KEY, record TEXT NOT NULL)')
  }
  load() { return this.db.prepare('SELECT record FROM records ORDER BY seq').all().map((r) => JSON.parse(r.record as string) as StoredRecord) }
  save(records: StoredRecord[]) {
    const { last } = this.db.prepare('SELECT COALESCE(MAX(seq), 0) AS last FROM records').get() as { last: number }
    const added = records.at(-1)!
    if (added.seq !== last + 1) throw new Error('Another writer added a record first')
    this.db.prepare('INSERT INTO records (seq, record) VALUES (?, ?)').run(added.seq, JSON.stringify(added))
  }
  close() { this.db.close() }
}
test('an admitted correction sets off one run, and nothing else does', async () => {
  const r = make(provider(wrong)); await r.adapt()
  const asked = await r.ask({ question: Q, lang: 'en', key: '1' })
  const c = await r.correct({ requestId: asked.id, proposed: 'It costs ₦5,150.' })
  assert.deepEqual(r.pending(), [])
  assert.equal(await r.adaptPending(), null, 'a report alone must not start a run')
  await r.admit(c.id, admitInput)
  assert.deepEqual(r.pending(), [c.id])
  const made = (await r.adaptPending())!
  assert.equal(made.run.body.trigger, 'correction')
  assert.equal(made.gate.body.verdict, 'passed')
  assert.equal(r.correctionState(c.id), 'in use')
  assert.equal(await r.adaptPending(), null, 'one correction gets one run')
  assert.equal((await r.adapt()).run.body.trigger, 'by hand')
})
test('on a shared store, one person’s correction changes the answer another person gets', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'plumb-store-'))
  const mine = new SqliteBackend(join(dir, 'records.db')), theirs = new SqliteBackend(join(dir, 'records.db'))
  try {
    const a = make(provider(wrong), undefined, mine), b = make(provider(wrong), undefined, theirs)
    await a.adapt()
    assert.equal((await b.ask({ question: Q, lang: 'en', key: 'before' })).body.answer, wrong)
    const asked = await a.ask({ question: Q, lang: 'en', key: 'a' })
    const c = await a.correct({ requestId: asked.id, proposed: 'It costs ₦5,150.' })
    await b.admit(c.id, admitInput)
    assert.equal((await a.adapt()).gate.body.verdict, 'passed')
    assert.match((await b.ask({ question: Q, lang: 'en', key: 'after' })).body.answer, /5,150/)
    assert.deepEqual(await b.store.verifyChain(), { ok: true })
  } finally { mine.close(); theirs.close(); rmSync(dir, { recursive: true, force: true }) }
})
test('rollback and automatic demotion are recorded with their cause', async () => {
  const r = make(provider(wrong))
  await assert.rejects(r.rollBack('x'), (e: PlumbError) => e.code === 'NOTHING_TO_ROLL_BACK')
  const { run } = await r.adapt()
  const served = r.servingId()
  assert.equal(served, run.body.artefact.id)
  assert.equal((await r.rollBack('Checking')).body.cause, 'Checking')
  assert.equal(r.servingId(), 'general')
  await r.adapt()
  assert.equal(r.servingId(), served)
  for (const id of ['nin-ussd', 'road-emergency', 'ncc-line']) {
    const item = CORPUS.documents.find((d) => d.id === id)!
    const a = await r.ask({ question: item.text.en!, lang: 'en', key: id })
    assert.equal(a.body.route, 'adapted')
    await r.correct({ requestId: a.id, proposed: 'something else' })
  }
  assert.equal(r.servingId(), 'general')
  const last = r.store.list<{ action: string; cause: string }>('serving').at(-1)!.body
  assert.equal(last.action, 'demoted')
  assert.match(last.cause, /3 of the last 3 answers were reported wrong/)
})
test('teaching a held-out answer retires that question from the gate', async () => {
  const r = make(provider(wrong))
  await r.adapt()
  const item = GROUND_TRUTH.find((i) => i.id === 'legal-aid-line')!
  const before = r.gateItems().length
  const a = await r.ask({ question: item.question.en, lang: 'en', key: '1' })
  const c = await r.correct({ requestId: a.id, proposed: item.answer })
  await r.admit(c.id, { ...admitInput, statement: item.answer, mustContain: '07031915990', checkQuestion: 'Phone line for free legal help?' })
  assert.equal(r.store.list('retirement').length, 1)
  assert.equal(r.gateItems().length, before, 'one retired, one check question added')
  await r.adapt()
})
test('answer keys are built from what a reviewer types', () => {
  assert.equal(answerKey('₦5,150'), 'num:5150')
  assert.equal(answerKey('*346#'), 'num:346|tel:346')
  assert.equal(answerKey('Zambezi Crescent'), 'text:Zambezi Crescent')
})
