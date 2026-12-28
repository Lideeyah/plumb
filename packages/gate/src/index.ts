import { grade, type ResultFile } from '@plumb/bench'
import { Reader, type Artefact } from '@plumb/adapt'
import { LANGS, type GroundTruthItem, type Lang } from '@plumb/corpus'

/** What can be put in front of people: the general model alone, or an artefact that answers first. */
export type Contender = { id: 'general'; artefact: null } | { id: string; artefact: Artefact }
export const GENERAL: Contender = { id: 'general', artefact: null }

export interface GateItem { id: string; key: string; questions: Partial<Record<Lang, string>>; origin: 'heldout' | 'withheld' | 'check-question' }
export interface EvalRow { itemId: string; lang: Lang; route: 'adapted' | 'general'; correct: boolean; costUsd: number; tokens: number; latencyMs: number; answered: boolean }

export interface Side { id: string; correct: number; n: number; accuracy: number; costPerTaskUsd: number; tokensPerTask: number; handledAlone: number }

export interface GatePolicy {
  /** Questions the candidate must win, net of any it loses, on the same sample. */
  minNetWins: number
  /** The candidate may not cost more per question than the incumbent. */
  maxCostRatio: number
}
export const GATE_POLICY: GatePolicy = { minNetWins: 1, maxCostRatio: 1 }

export interface GateDecision {
  candidate: Side
  incumbent: Side
  evaluation: { dataset: string; version: string; seed: number; n: number; items: number; generalRunId: string }
  threshold: GatePolicy
  wins: number
  losses: number
  net: number
  /** Net wins beyond, or short of, what was required. */
  marginNet: number
  marginPoints: number
  /** Chance of a split at least this lopsided if both were equally good. */
  signTestP: number
  verdict: 'passed' | 'failed'
  reasons: string[]
}

export function toGateItems(items: GroundTruthItem[]): GateItem[] {
  return items.filter((i) => i.split !== 'train').map((i) => ({ id: i.id, key: i.key, questions: i.question, origin: i.split as 'heldout' | 'withheld' }))
}

export type GeneralResults = { runId: string; rows: Map<string, ResultFile['items'][number]>; meanCost: number; meanTokens: number; meanLatency: number }
export function indexGeneral(file: ResultFile): GeneralResults {
  const n = file.items.length || 1
  const sum = (f: (r: ResultFile['items'][number]) => number) => file.items.reduce((s, r) => s + f(r), 0) / n
  return {
    runId: file.runId, rows: new Map(file.items.map((r) => [`${r.itemId}:${r.lang}`, r])),
    meanCost: sum((r) => r.costUsd), meanTokens: sum((r) => r.tokensIn + r.tokensOut), meanLatency: sum((r) => r.latencyMs),
  }
}

/**
 * Scores a contender exactly as it would serve: the artefact answers what it is
 * sure of, everything else goes to the general model. General-model outcomes come
 * from its recorded run, so both sides face the same replies. A question the
 * general model was never asked counts as wrong, for both sides alike.
 */
export function evaluate(contender: Contender, items: GateItem[], general: GeneralResults): EvalRow[] {
  const reader = contender.artefact ? new Reader(contender.artefact) : null
  const rows: EvalRow[] = []
  for (const item of items) for (const lang of LANGS) {
    const question = item.questions[lang]
    if (!question) continue
    if (reader) {
      const started = performance.now()
      const r = reader.read(question, lang)
      if (r.sure) {
        // The right figure from the wrong statement is still a wrong answer.
        const correct = r.document!.id === item.id && grade(r.text, item.key, lang)
        rows.push({ itemId: item.id, lang, route: 'adapted', correct, costUsd: 0, tokens: 0, latencyMs: performance.now() - started, answered: true })
        continue
      }
    }
    const g = general.rows.get(`${item.id}:${lang}`)
    rows.push({
      itemId: item.id, lang, route: 'general', correct: g?.correct ?? false, answered: g !== undefined,
      costUsd: g?.costUsd ?? general.meanCost, tokens: g ? g.tokensIn + g.tokensOut : general.meanTokens, latencyMs: g?.latencyMs ?? general.meanLatency,
    })
  }
  return rows
}

export function side(id: string, rows: EvalRow[]): Side {
  const n = rows.length || 1
  const correct = rows.filter((r) => r.correct).length
  return {
    id, correct, n: rows.length, accuracy: correct / n,
    costPerTaskUsd: rows.reduce((s, r) => s + r.costUsd, 0) / n, tokensPerTask: rows.reduce((s, r) => s + r.tokens, 0) / n,
    handledAlone: rows.filter((r) => r.route === 'adapted').length / n,
  }
}

export function signTest(wins: number, losses: number): number {
  const n = wins + losses
  if (n === 0) return 1
  let logC = 0, tail = 0
  const k = Math.max(wins, losses)
  for (let i = 0; i <= n; i++) {
    if (i >= k) tail += Math.exp(logC - n * Math.LN2)
    logC += Math.log(n - i) - Math.log(i + 1)
  }
  return Math.min(1, 2 * tail)
}

export function decide(args: {
  candidate: Contender; incumbent: Contender; items: GateItem[]; general: GeneralResults
  dataset: string; version: string; seed: number; policy?: GatePolicy
}): GateDecision {
  const policy = args.policy ?? GATE_POLICY
  const c = evaluate(args.candidate, args.items, args.general)
  const i = evaluate(args.incumbent, args.items, args.general)
  const cs = side(args.candidate.id, c), is = side(args.incumbent.id, i)
  let wins = 0, losses = 0
  c.forEach((row, k) => {
    if (row.correct && !i[k]!.correct) wins++
    if (!row.correct && i[k]!.correct) losses++
  })
  const net = wins - losses
  const reasons: string[] = []
  if (net < policy.minNetWins) reasons.push(net === 0 ? 'No better than what is serving now' : net < 0 ? 'Worse than what is serving now' : 'Not enough of an improvement')
  if (cs.costPerTaskUsd > is.costPerTaskUsd * policy.maxCostRatio + 1e-12) reasons.push('Costs more per question')
  return {
    candidate: cs, incumbent: is,
    evaluation: { dataset: args.dataset, version: args.version, seed: args.seed, n: c.length, items: args.items.length, generalRunId: args.general.runId },
    threshold: policy, wins, losses, net, marginNet: net - policy.minNetWins, marginPoints: (cs.accuracy - is.accuracy) * 100,
    signTestP: signTest(wins, losses), verdict: reasons.length ? 'failed' : 'passed', reasons,
  }
}
