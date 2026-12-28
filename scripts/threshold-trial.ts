/**
 * pnpm threshold-trial
 * What a stricter threshold does to the loop. It is a trial: nothing here serves.
 *
 * The rule reads training questions only. Every training question is asked twice
 * without its own examples, once with its statement in the index and once with it
 * taken out. The threshold is the lowest confidence step at which no more than
 * 1 in 20 of the questions with no statement still get an answer.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { confidenceOf, openAdapter, rank, signalOf, StatementIndex, type Adapter, type Artefact } from '@plumb/adapt'
import { words, type Provider } from '@plumb/bench'
import { CORPUS, GROUND_TRUTH, type Family } from '@plumb/corpus'
import { Runtime } from '@plumb/serve'
import { MemoryBackend, sha256, Store } from '@plumb/store'
import { logRun, resultFiles, SEED } from './lib.ts'

export const ABSENT_CAP = 0.05

/** The adapter's cue words, relearned as if one statement's example questions did not exist. */
function cuesWithout(a: Artefact, docId: string): Artefact['cues'] {
  const families = Object.keys(a.cues) as Family[]
  const family = new Map(a.documents.map((d) => [d.id, d.family]))
  const counts = Object.fromEntries(families.map((f) => [f, new Map<string, number>()])) as Record<Family, Map<string, number>>
  const totals = new Map<string, number>()
  for (const q of a.examples) {
    const f = family.get(q.docId)
    if (q.docId === docId || !f) continue
    const w = words(q.text)
    for (const t of new Set([...w, ...w.slice(1).map((x, i) => `${w[i]} ${x}`)])) {
      counts[f].set(t, (counts[f].get(t) ?? 0) + 1)
      totals.set(t, (totals.get(t) ?? 0) + 1)
    }
  }
  const cues = Object.fromEntries(families.map((f) => [f, {}])) as Artefact['cues']
  for (const [t, n] of totals) {
    if (n < 2) continue
    for (const f of families) cues[f][t] = Math.round((Math.log(((counts[f].get(t) ?? 0) + 0.3) / (n + 1.5)) - Math.log(1 / families.length)) * 1000) / 1000
  }
  return cues
}

/** An artefact carries training questions only, so there is no held-out question to see here. */
export function trainingOutcomes(a: Artefact) {
  return [...new Set(a.examples.map((e) => e.docId))].flatMap((docId) => {
    const others = a.examples.filter((e) => e.docId !== docId), cues = cuesWithout(a, docId)
    const indexes = [[true, new StatementIndex(a.documents, others)], [false, new StatementIndex(a.documents.filter((d) => d.id !== docId), others)]] as const
    return a.examples.filter((e) => e.docId === docId).flatMap((q) => indexes.map(([present, index]) => {
      const matches = rank(index.signals(q.text, q.lang, cues), a.weights)
      return { confidence: confidenceOf(signalOf(matches), a.calibration), present, right: present && matches[0]?.docId === docId }
    }))
  })
}
export async function stricter(a: Artefact): Promise<Artefact> {
  const absent = trainingOutcomes(a).filter((o) => !o.present)
  const steps = [...new Set(a.calibration.map((s) => s.confidence))].sort((x, y) => x - y)
  const threshold = steps.find((t) => t >= a.threshold && absent.filter((o) => o.confidence >= t).length <= ABSENT_CAP * absent.length) ?? 1.01
  if (threshold === a.threshold) return a
  const { corpusVersion, documents, examples, weights, cues, contextPolicy, answerShape, calibration } = a
  return { ...a, threshold, id: `reader-${(await sha256(JSON.stringify({ corpusVersion, documents, examples, weights, cues, contextPolicy, answerShape, calibration, threshold }))).slice(0, 8)}` }
}

export interface TrialRow { itemId: string; verdict: 'passed' | 'failed'; wins: number; losses: number; reasons: string[] }
export interface Trial { finishedAt: string; cap: number; steps: { threshold: number; absentAnswered: number; absentAsked: number; presentRight: number; presentAsked: number }[]; arms: { threshold: number; artefactId: string; corrections: TrialRow[] }[] }

/** One correction at a time, for each held-out question whose answer the corpus lacks, on a store of its own. */
async function corrections(adapter: Adapter) {
  const general = resultFiles().map((f) => f.data).filter((f) => f.arm === 'general-civic').at(-1)!
  // Only the correction matters here, so nothing outside is asked.
  const provider: Provider = { id: 'none', label: 'None', model: 'none', price: general.price, billed: false, minIntervalMs: 0, async complete() { throw new Error('not asked in this trial') } }
  const rows: TrialRow[] = []
  let serving: Artefact | null = null
  for (const item of GROUND_TRUTH.filter((i) => i.split === 'withheld')) {
    const r = new Runtime({ store: new Store(new MemoryBackend()), corpus: CORPUS, items: GROUND_TRUTH, general, provider, seed: SEED, adapter })
    await r.adapt()
    serving = r.contender(r.servingId()).artefact
    const asked = await r.ask({ question: item.question.en, lang: 'en', key: item.id })
    const c = await r.correct({ requestId: asked.id, proposed: item.answer })
    await r.admit(c.id, { sourceName: item.source.name, sourceUrl: item.source.url, statement: item.answer, mustContain: item.key.split(/[|&]/)[0]!.replace(/^\w+:/, ''), checkQuestion: item.question.pcm, checkLang: 'pcm' })
    const g = (await r.adaptPending())!.gate.body
    rows.push({ itemId: item.id, verdict: g.verdict, wins: g.wins, losses: g.losses, reasons: g.reasons })
  }
  return { threshold: serving!.threshold, artefactId: serving!.id, corrections: rows }
}

if (process.argv[1]?.endsWith('threshold-trial.ts')) {
  const strict: Adapter = { name: 'open', async propose(...args) { const c = await openAdapter.propose(...args); return { ...c, artefact: await stricter(c.artefact) } } }
  const { artefact } = await openAdapter.propose(CORPUS, GROUND_TRUTH.filter((i) => i.split !== 'train'))
  const seen = trainingOutcomes(artefact), present = seen.filter((o) => o.present), absent = seen.filter((o) => !o.present)
  const steps = [...new Set(artefact.calibration.map((s) => s.confidence))].filter((t) => t >= artefact.threshold)
    .map((threshold) => ({ threshold, absentAnswered: absent.filter((o) => o.confidence >= threshold).length, absentAsked: absent.length, presentRight: present.filter((o) => o.right && o.confidence >= threshold).length, presentAsked: present.length }))
  const arms = [await corrections(openAdapter), await corrections(strict)]
  const trial: Trial = { finishedAt: new Date().toISOString(), cap: ABSENT_CAP, steps, arms }
  mkdirSync('results/trials', { recursive: true })
  const path = 'results/trials/threshold-corrections.json'
  writeFileSync(path, `${JSON.stringify(trial, null, 1)}\n`)
  logRun(path, { runId: 'threshold-corrections', status: 'complete', n: arms.reduce((s, a) => s + a.corrections.length, 0), listPriceUsd: 0, billedUsd: 0 })
  for (const a of arms) console.log(a.threshold, a.artefactId, `${a.corrections.filter((c) => c.verdict === 'passed').length} of ${a.corrections.length} passed`, JSON.stringify(a.corrections.reduce<Record<string, number>>((m, c) => { const k = c.reasons[0] ?? 'passed'; m[k] = (m[k] ?? 0) + 1; return m }, {})))
  console.log(JSON.stringify(steps))
}
