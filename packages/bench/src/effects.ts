import type { Lang } from '@plumb/corpus'

/**
 * The two effects, separated per item rather than inferred from averages.
 *
 *   known            right in English and in every target language asked
 *   language-failure right in English, wrong in at least one target language
 *   knowledge-failure wrong in English and in every target language
 *   mixed            wrong in English, right somewhere else
 */
export type Effect = 'known' | 'language-failure' | 'knowledge-failure' | 'mixed'

export interface Outcome { itemId: string; lang: Lang; correct: boolean }

export interface ItemEffect { itemId: string; effect: Effect; wrongIn: Lang[]; asked: Lang[] }

export function classify(outcomes: Outcome[]): ItemEffect[] {
  const byItem = new Map<string, Outcome[]>()
  for (const o of outcomes) byItem.set(o.itemId, [...(byItem.get(o.itemId) ?? []), o])
  const out: ItemEffect[] = []
  for (const [itemId, list] of byItem) {
    const en = list.find((o) => o.lang === 'en')
    const targets = list.filter((o) => o.lang !== 'en')
    if (!en || targets.length === 0) continue
    const wrongIn = list.filter((o) => !o.correct).map((o) => o.lang)
    const anyTargetRight = targets.some((o) => o.correct)
    const effect: Effect = en.correct
      ? targets.every((o) => o.correct) ? 'known' : 'language-failure'
      : anyTargetRight ? 'mixed' : 'knowledge-failure'
    out.push({ itemId, effect, wrongIn, asked: list.map((o) => o.lang) })
  }
  return out
}

export function countEffects(effects: ItemEffect[]): Record<Effect, number> {
  const counts: Record<Effect, number> = { known: 0, 'language-failure': 0, 'knowledge-failure': 0, mixed: 0 }
  for (const e of effects) counts[e.effect]++
  return counts
}

/** Wilson 95% interval. Small samples deserve a visible width. */
export function wilson(correct: number, n: number): [number, number] {
  if (n === 0) return [0, 1]
  const z = 1.959964
  const p = correct / n
  const d = 1 + (z * z) / n
  const c = (p + (z * z) / (2 * n)) / d
  const h = (z / d) * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))
  return [Math.max(0, c - h), Math.min(1, c + h)]
}
