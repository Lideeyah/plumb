import assert from 'node:assert/strict'
import { test } from 'node:test'
import { classify, costOf, countEffects, grade, gradeChoice, parseNumbered, ProviderError, runBench, sample, SpendCeilingError, SpendGuard, wilson, type Provider, type Task } from '@plumb/bench'

const meta = { runId: 'fixture', title: 'fixture', dataset: { id: 'fixture', version: '1', split: 'test' }, arm: 'fixture', seed: 1 }
const fake = (reply: (user: string, call: number) => string, price = { inputPerM: 1, outputPerM: 1, source: 'fixture' }): Provider & { calls: number } => {
  const p = {
    id: 'fixture', label: 'Fixture', model: 'fixture', price, billed: true, minIntervalMs: 0, calls: 0,
    async complete(_s: string, user: string) { p.calls++; return { text: reply(user, p.calls), model: 'fixture', tokensIn: 100, tokensOut: 50, latencyMs: 5 } },
  }
  return p
}

test('grading reads numbers, phone codes and names in any language', () => {
  assert.ok(grade('Ó jẹ́ ₦28,574 péré.', 'num:28574', 'yo'))
  assert.ok(!grade('₦2,857', 'num:28574'))
  assert.ok(grade('Call 0800-1-623322 now', 'tel:08001623322'))
  assert.ok(grade('+234 703 191 5990', 'tel:07031915990'))
  assert.ok(grade('Dial 4632 0700-CALL-INEC', 'tel:4632'))
  assert.ok(!grade('62', 'tel:622'))
  assert.ok(grade('between 1 and 5 days', 'num:1&num:5'))
  assert.ok(!grade('5 days', 'num:1&num:5'))
  assert.ok(grade('sau shida a shekara', 'num:6', 'ha'))
})
test('a Yoruba word that looks like an Igbo numeral is not read as one', () => {
  assert.ok(!grade('ọjọ́ iṣẹ́ kan', 'num:5', 'yo'))
  assert.ok(grade('ụbọchị ise', 'num:5', 'ig'))
})
test('multiple choice takes the first standalone letter', () => {
  assert.ok(gradeChoice('B. because', 'B'))
  assert.ok(!gradeChoice('A', 'B'))
})
test('the two effects are told apart per item', () => {
  const row = (itemId: string, lang: 'en' | 'yo' | 'ha', correct: boolean) => ({ itemId, lang, correct })
  const effects = classify([
    row('know', 'en', false), row('know', 'yo', false), row('know', 'ha', false),
    row('lang', 'en', true), row('lang', 'yo', false), row('lang', 'ha', true),
    row('both', 'en', true), row('both', 'yo', true),
    row('odd', 'en', false), row('odd', 'ha', true),
  ])
  assert.deepEqual(effects.map((e) => e.effect), ['knowledge-failure', 'language-failure', 'known', 'mixed'])
  assert.deepEqual(effects[1]!.wrongIn, ['yo'])
  assert.equal(countEffects(effects)['language-failure'], 1)
})
test('sampling is reproducible from its seed', () => {
  const pool = Array.from({ length: 50 }, (_, i) => i)
  assert.deepEqual(sample(pool, 8, 7), sample(pool, 8, 7))
  assert.notDeepEqual(sample(pool, 8, 7), sample(pool, 8, 8))
})
test('numbered replies are split per question and survive a missing line', () => {
  assert.deepEqual(parseNumbered('1. one\n2) two\nmore\n3. three', 3), ['one', 'two more', 'three'])
  assert.deepEqual(parseNumbered('1. one', 2), ['one', ''])
})
test('the spend ceiling refuses a call before it is made and keeps earlier results', async () => {
  const provider = fake(() => '16', { inputPerM: 1e6, outputPerM: 0, source: 'fixture' }) // $100 a call
  const tasks: Task[] = Array.from({ length: 5 }, (_, i) => ({ itemId: `i${i}`, lang: 'en', prompt: 'q', grade: (a) => a === '16' }))
  const guard = new SpendGuard(0, 700)
  const r = await runBench({ provider, tasks, guard, batchSize: 1, system: '', meta })
  assert.equal(r.status, 'stopped')
  assert.match(r.stopReason!, /SPEND_CEILING/)
  assert.ok(r.items.length > 0 && r.items.length < 5)
  assert.equal(provider.calls, r.items.length)
  assert.ok(guard.spent <= 700)
  assert.throws(() => new SpendGuard(4.99, 5).reserve(0.02), SpendCeilingError)
})
test('a spent quota stops the run and keeps partial results; a slow-down is retried', async () => {
  const tasks: Task[] = Array.from({ length: 3 }, (_, i) => ({ itemId: `i${i}`, lang: 'en', prompt: 'q', grade: () => true }))
  const quota = fake((_u, n) => { if (n === 2) throw new ProviderError('QUOTA_USED', 'none left'); return 'x' })
  const r = await runBench({ provider: quota, tasks, guard: new SpendGuard(), batchSize: 1, system: '', meta })
  assert.equal(r.items.length, 1)
  assert.match(r.stopReason!, /QUOTA_USED/)
  const slow = fake((_u, n) => { if (n === 1) throw new ProviderError('RATE_LIMITED', 'slow', 1); return 'x' })
  assert.equal((await runBench({ provider: slow, tasks, guard: new SpendGuard(), batchSize: 3, system: '', meta, sleep: async () => {} })).status, 'complete')
})
test('cost and interval arithmetic', () => {
  assert.equal(costOf({ inputPerM: 2, outputPerM: 10, source: '' }, 1e6, 1e5), 3)
  const [lo, hi] = wilson(5, 10)
  assert.ok(lo > 0.2 && lo < 0.3 && hi > 0.7 && hi < 0.8)
})
