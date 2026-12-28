import assert from 'node:assert/strict'
import { test } from 'node:test'
import { openAdapter } from '@plumb/adapt'
import type { ResultFile } from '@plumb/bench'
import { CORPUS, GROUND_TRUTH, LANGS } from '@plumb/corpus'
import { decide, GENERAL, indexGeneral, signTest, toGateItems } from '@plumb/gate'

const items = toGateItems(GROUND_TRUTH)
const general = (right: boolean, cost = 1e-4) => indexGeneral({
  runId: 'fixture', items: items.flatMap((i) => LANGS.map((lang) => ({ itemId: i.id, lang, answer: '', correct: right, tokensIn: 50, tokensOut: 20, latencyMs: 1, costUsd: cost }))),
} as unknown as ResultFile)
const args = { items, dataset: 'fixture', version: '1', seed: 7 }

test('a better and cheaper candidate passes, on the same sample', async () => {
  const { artefact } = await openAdapter.propose(CORPUS, GROUND_TRUTH)
  const d = decide({ candidate: { id: artefact.id, artefact }, incumbent: GENERAL, general: general(false), ...args })
  assert.equal(d.verdict, 'passed')
  assert.equal(d.candidate.n, d.incumbent.n)
  assert.ok(d.net > 0 && d.candidate.costPerTaskUsd <= d.incumbent.costPerTaskUsd)
})
test('a worse candidate is refused with the margin it fell short by', async () => {
  const { artefact } = await openAdapter.propose(CORPUS, GROUND_TRUTH)
  const broken = { ...artefact, id: 'broken', weights: { ...artefact.weights, word: -1, gram: -2, coverage: -1 }, threshold: 0 }
  const d = decide({ candidate: { id: 'broken', artefact: broken }, incumbent: GENERAL, general: general(true), ...args })
  assert.equal(d.verdict, 'failed')
  assert.ok(d.marginNet < 0 && d.net < 0)
  assert.match(d.reasons.join(), /Worse/)
})
test('an identical candidate is refused: a tie is not a win', async () => {
  const { artefact } = await openAdapter.propose(CORPUS, GROUND_TRUTH)
  const c = { id: artefact.id, artefact }
  const d = decide({ candidate: c, incumbent: c, general: general(false), ...args })
  assert.equal(d.verdict, 'failed')
  assert.equal(d.marginNet, -1)
})
test('a candidate that wins but costs more is refused', async () => {
  const { artefact } = await openAdapter.propose(CORPUS, GROUND_TRUTH)
  const d = decide({ candidate: GENERAL, incumbent: { id: artefact.id, artefact }, general: general(true), ...args })
  assert.ok(d.reasons.includes('Costs more per question'))
  assert.equal(d.verdict, 'failed')
})
test('sign test', () => {
  assert.equal(signTest(0, 0), 1)
  assert.equal(signTest(1, 0), 1)
  assert.ok(Math.abs(signTest(5, 0) - 0.0625) < 1e-9)
})
