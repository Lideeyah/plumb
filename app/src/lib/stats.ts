import { classify, countEffects, wilson, type ResultFile } from '@plumb/bench'
import { GROUND_TRUTH, LANGS, type Lang } from '@plumb/corpus'
import { GENERAL, evaluate, toGateItems, type EvalRow } from '@plumb/gate'
import type { GateBody, RunBody } from '@plumb/serve'
import type { StoredRecord } from '@plumb/store'
import taxFile from '../../../results/token-tax.json'
import type { Source } from '../ui/figure.tsx'
import { runtime, shippedThrough, store } from './runtime.ts'

const files = Object.entries(import.meta.glob<ResultFile>('../../../results/runs/*.json', { eager: true, import: 'default' }))
  .map(([path, file]) => ({ file, src: { id: path.replace(/^.*?results\//, 'results/'), n: file.sampleSize, at: file.finishedAt, kind: 'measured' } as Source }))
  .sort((a, b) => a.src.id.localeCompare(b.src.id))
/** The newest result for an arm, or null when that arm has not been run. */
export const arm = (name: string) => files.filter((f) => f.file.arm === name && f.file.sampleSize > 0).at(-1) ?? null

export const accuracy = (rows: { correct: boolean }[]) => (rows.length ? rows.filter((r) => r.correct).length / rows.length : 0)
export const inLang = <T extends { lang: Lang }>(rows: T[], ...langs: Lang[]) => rows.filter((r) => langs.includes(r.lang))
export const OTHER = LANGS.filter((l) => l !== 'en')
export const range = (rows: { correct: boolean }[]) => wilson(rows.filter((r) => r.correct).length, rows.length)
export const effectsOf = (rows: { itemId: string; lang: Lang; correct: boolean }[]) => { const items = classify(rows); return { items, counts: countEffects(items) } }

export const tax = taxFile
export const taxSource = (n: number): Source => ({ id: 'results/token-tax.json', n, at: taxFile.measuredAt, kind: 'measured' })

export const gates = () => store.list<GateBody>('gate')
export const runs = () => store.list<RunBody>('run')
export const recordSource = (r: StoredRecord, n: number, kind: Source['kind'] = 'measured'): Source => ({ id: r.id, n, at: r.at, kind })

/** The gate that let the serving artefact through, with its answers question by question. */
export function serving() {
  const id = runtime.servingId()
  const gate = gates().findLast((g) => g.body.candidate.id === id && g.body.verdict === 'passed') ?? null
  if (!gate) return null
  return { id, gate, src: recordSource(gate, gate.body.evaluation.n) }
}
/**
 * The published measurement: the shipped version and the general model alone, on
 * every held-out question. Corrections and runs in this browser do not move it.
 */
export const published = (() => {
  const gate = gates().findLast((g) => g.seq <= shippedThrough && g.body.verdict === 'passed')!
  const items = toGateItems(GROUND_TRUTH)
  return { src: recordSource(gate, gate.body.evaluation.n), adapted: evaluate(runtime.contender(gate.body.candidate.id), items, runtime.general), general: evaluate(GENERAL, items, runtime.general) }
})()
let memo: { key: string; rows: { adapted: EvalRow[]; general: EvalRow[] } } | null = null
/** Replays the held-out questions through what is serving now and through the general model alone. */
export function heldOut() {
  const key = `${runtime.servingId()}|${store.list('correction-status').length}|${store.list('retirement').length}`
  if (memo?.key !== key) {
    const items = runtime.gateItems()
    memo = { key, rows: { adapted: evaluate(runtime.contender(runtime.servingId()), items, runtime.general), general: evaluate(GENERAL, items, runtime.general) } }
  }
  return memo.rows
}
