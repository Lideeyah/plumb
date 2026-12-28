import { sha256 } from '@plumb/store'
import { words } from '@plumb/bench'
import { assertNoHeldOut, type Corpus, type Family } from '@plumb/corpus'
import { rank, signalOf, StatementIndex, type Match, type Signals } from './reader.ts'
import type { Adapter, Artefact, Candidate, MatchWeights } from './types.ts'

const FAMILIES: Family[] = ['cost', 'when', 'who', 'contact', 'how']
/** A wrong confident answer is counted as costing twice what a missed one does. */
const WRONG_COST = 2

function learnCues(corpus: Corpus, without?: string): Artefact['cues'] {
  const family = new Map(corpus.documents.map((d) => [d.id, d.family]))
  const counts = Object.fromEntries(FAMILIES.map((f) => [f, new Map<string, number>()])) as Record<Family, Map<string, number>>
  const totals = new Map<string, number>()
  for (const q of corpus.questions) {
    if (q.docId === without) continue
    const f = family.get(q.docId)
    if (!f) continue
    const w = words(q.text)
    for (const t of new Set([...w, ...w.slice(1).map((x, i) => `${w[i]} ${x}`)])) {
      counts[f].set(t, (counts[f].get(t) ?? 0) + 1)
      totals.set(t, (totals.get(t) ?? 0) + 1)
    }
  }
  const cues = Object.fromEntries(FAMILIES.map((f) => [f, {}])) as Artefact['cues']
  for (const [t, n] of totals) {
    if (n < 2) continue
    for (const f of FAMILIES) {
      const v = Math.log(((counts[f].get(t) ?? 0) + 0.3) / (n + 1.5)) - Math.log(1 / FAMILIES.length)
      cues[f][t] = Math.round(v * 1000) / 1000
    }
  }
  return cues
}

interface Case { docId: string; family: Family; present: Signals[]; absent: Signals[] }

/** Pool-adjacent-violators: turns raw signals into a confidence that only rises with the signal. */
function calibrate(points: { signal: number; right: boolean }[]): Artefact['calibration'] {
  const sorted = [...points].sort((a, b) => a.signal - b.signal)
  const blocks: { signal: number; right: number; n: number }[] = []
  for (const p of sorted) {
    blocks.push({ signal: p.signal, right: p.right ? 1 : 0, n: 1 })
    while (blocks.length > 1) {
      const b = blocks.at(-1)!, a = blocks.at(-2)!
      if (a.right / a.n < b.right / b.n) break
      blocks.splice(-2, 2, { signal: a.signal, right: a.right + b.right, n: a.n + b.n })
    }
  }
  // One imaginary right and one imaginary wrong case keep small blocks from claiming certainty.
  // Smoothing can make a small top block dip below its neighbour, so the running
  // maximum is kept: a stronger match is never trusted less than a weaker one.
  let floor = 0
  return blocks.map((b) => ({ signal: b.signal, confidence: (floor = Math.max(floor, (b.right + 1) / (b.n + 2))) }))
}

/**
 * The open adapter. No gradients, no accelerator, no account and no network.
 * It learns from the corpus and from admitted corrections, and never touches the
 * weights of any language model.
 */
export const openAdapter: Adapter = {
  name: 'open',
  async propose(corpus, evalSet, opts = {}): Promise<Candidate> {
    const step = async (s: string) => { log.push(s); await opts.onStep?.(s) }
    const log: string[] = []
    await step('Checking that no held-out question is in the corpus')
    assertNoHeldOut(corpus, evalSet)

    await step('Indexing the checked statements')
    const examples = corpus.questions.map((q) => ({ docId: q.docId, lang: q.lang, text: q.text }))
    const cues = learnCues(corpus)

    // Every training question is scored twice, never seeing its own statement's
    // example questions: once with its statement in the index, once without it.
    // The second case is what an unanswerable question looks like.
    await step('Scoring each training question with and without its own statement')
    const cases: Case[] = []
    const family = new Map(corpus.documents.map((d) => [d.id, d.family]))
    for (const docId of new Set(corpus.questions.map((q) => q.docId))) {
      const others = examples.filter((e) => e.docId !== docId)
      const heldCues = learnCues(corpus, docId)
      const withDoc = new StatementIndex(corpus.documents, others)
      const withoutDoc = new StatementIndex(corpus.documents.filter((d) => d.id !== docId), others)
      for (const q of corpus.questions.filter((x) => x.docId === docId)) {
        cases.push({ docId, family: family.get(docId)!, present: withDoc.signals(q.text, q.lang, heldCues), absent: withoutDoc.signals(q.text, q.lang, heldCues) })
      }
    }

    await step('Searching for the matching weights that answer most training questions')
    let evaluations = 0
    const score = (w: MatchWeights) => {
      evaluations++
      let total = 0
      for (const c of cases) {
        const r = rank(c.present, w)
        const at = r.findIndex((m) => m.docId === c.docId)
        total += at === 0 ? 1 + 0.05 * Math.min(1, r[0]!.score - (r[1]?.score ?? 0)) : at > 0 ? 0.1 / (at + 1) : 0
      }
      return total
    }
    let weights: MatchWeights = { word: 1, gram: 1, coverage: 1, kind: 0.2, example: 1, name: 0 }
    let best = score(weights)
    const grid = [0, 0.1, 0.2, 0.35, 0.5, 0.75, 1, 1.5, 2, 3, 4]
    for (let round = 0; round < 4; round++) {
      let moved = false
      for (const key of ['gram', 'coverage', 'kind', 'example', 'name'] as const) { // the word weight is fixed, since only ratios matter
        for (const value of grid) {
          const trial = { ...weights, [key]: value }
          const s = score(trial)
          if (s > best + 1e-9) { best = s; weights = trial; moved = true }
        }
      }
      if (!moved) break
    }

    await step('Learning how much context each kind of question needs')
    const ranked: { c: Case; present: Match[]; absent: Match[] }[] =
      cases.map((c) => ({ c, present: rank(c.present, weights), absent: rank(c.absent, weights) }))
    const contextPolicy = Object.fromEntries(FAMILIES.map((f) => {
      const mine = ranked.filter((r) => r.c.family === f)
      const recall = (k: number) => mine.filter((r) => r.present.slice(0, k).some((m) => m.docId === r.c.docId)).length
      let k = 1
      for (let t = 2; t <= 5; t++) if (recall(t) > recall(k)) k = t
      return [f, mine.length ? k : 3]
    })) as Artefact['contextPolicy']
    const answerShape = Object.fromEntries(FAMILIES.map((f) => {
      const docs = corpus.documents.filter((d) => d.family === f)
      const share = (re: RegExp) => docs.filter((d) => re.test(Object.values(d.text)[0] ?? '')).length / Math.max(1, docs.length)
      const unit = share(/₦/) > 0.5 ? 'naira' : share(/\b(call|dial|text|email|write)\b|@/i) > 0.5 ? 'number to call'
        : share(/\b(days?|hours?|weeks?|months?|years?|\d+:\d+|20\d\d)\b/i) > 0.5 ? (f === 'who' ? 'count' : 'duration') : f === 'who' ? 'count' : 'instruction'
      return [f, { unit, showsNote: docs.some((d) => d.note) }]
    })) as Artefact['answerShape']

    await step('Calibrating how sure to be, and when to pass a question on')
    const points = ranked.flatMap((r) => [
      { signal: signalOf(r.present), right: r.present[0]?.docId === r.c.docId },
      { signal: signalOf(r.absent), right: false },
    ])
    const calibration = calibrate(points)
    let threshold = 1.01, value = 0
    for (const s of calibration) {
      const answered = points.filter((p) => p.signal >= s.signal)
      const right = answered.filter((p) => p.right).length
      const v = right - WRONG_COST * (answered.length - right)
      if (v > value) { value = v; threshold = s.confidence }
    }

    const learnedParameters = 5 + calibration.length * 2 + 1 + FAMILIES.length + Object.values(cues).reduce((n, c) => n + Object.keys(c).length, 0)
    const correctInTraining = ranked.filter((r) => r.present[0]?.docId === r.c.docId).length
    const body = { corpusVersion: corpus.version, documents: corpus.documents, examples, weights, cues, contextPolicy, answerShape, calibration, threshold }
    const id = `reader-${(await sha256(JSON.stringify(body))).slice(0, 8)}`
    await step(`Built ${id}`)
    return {
      artefact: {
        id, kind: 'checked-statement reader', adapter: 'open',
        description: 'Matches a question to a checked statement and answers with it, in the language asked. Learned without gradients from the corpus and admitted corrections.',
        ...body, training: { questions: cases.length, correctInTraining, learnedParameters, evaluations },
      },
      correctionIds: opts.correctionIds ?? [], fallback: null, log,
    }
  },
}
