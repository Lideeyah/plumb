import assert from 'node:assert/strict'
import { test } from 'node:test'
import { assertNoHeldOut, buildAll, CORPUS, GROUND_TRUTH, heldOutIntersection, HeldOutLeakError, LANGS, RAW_ITEMS } from '@plumb/corpus'
import { grade } from '@plumb/bench'

test('the ground truth is large enough, complete in every language and sourced', () => {
  assert.ok(GROUND_TRUTH.length >= 60)
  for (const i of GROUND_TRUTH) {
    for (const l of LANGS) assert.ok(i.question[l]?.length > 5, `${i.id} ${l}`)
    assert.match(i.source.url, /^https:\/\//)
    assert.ok(i.source.checkedAt && i.source.evidence)
  }
})
test('every statement contains its own answer in every language', () => {
  for (const r of RAW_ITEMS) r.s.forEach((s, i) => assert.ok(grade(s, r.key, LANGS[i]), `${r.id} ${LANGS[i]}: ${s}`))
})
test('no question gives its own answer away', () => {
  for (const r of RAW_ITEMS.filter((x) => x.split !== 'train')) r.q.forEach((q, i) => assert.ok(!grade(q, r.key, LANGS[i]), `${r.id} ${LANGS[i]}: ${q}`))
})
test('held-out questions and the corpus do not intersect', () => {
  assert.deepEqual(heldOutIntersection(CORPUS, GROUND_TRUTH), [])
})
test('a leak is caught, whether it is a question or a withheld answer', () => {
  const held = GROUND_TRUTH.find((i) => i.split === 'heldout')!
  const withheld = GROUND_TRUTH.find((i) => i.split === 'withheld')!
  const asQuestion = { ...CORPUS, questions: [...CORPUS.questions, { id: 'x', docId: 'nin-cost', lang: 'yo' as const, text: `  ${held.question.yo.toUpperCase()} ` }] }
  assert.throws(() => assertNoHeldOut(asQuestion, GROUND_TRUTH), HeldOutLeakError)
  const asAnswer = { ...CORPUS, documents: [...CORPUS.documents, { ...CORPUS.documents[0]!, id: 'y', text: { en: withheld.answer } }] }
  assert.throws(() => assertNoHeldOut(asAnswer, GROUND_TRUTH), HeldOutLeakError)
})
test('an item whose source phrase was not found is not ground truth', () => {
  const checks = RAW_ITEMS.map((r) => ({ id: r.id, url: r.url, evidenceFound: r.id !== 'nin-cost', keyFound: true, conflictFound: null, httpStatus: 200 }))
  const { items, corpus } = buildAll({ checkedAt: '2026-01-01T00:00:00Z', checks })
  assert.ok(!items.some((i) => i.id === 'nin-cost') && !corpus.documents.some((d) => d.id === 'nin-cost'))
})
