import { RAW_ITEMS } from './items.ts'
import { LANGS, type Corpus, type GroundTruthItem, type Provenance, type RawItem, type Rendered, type SourceCheck } from './types.ts'

const rendered = (list: string[]): Rendered =>
  Object.fromEntries(LANGS.map((l, i) => [l, list[i]!])) as Rendered

export function buildAll(input: { checkedAt: string; checks: SourceCheck[] }, raw: RawItem[] = RAW_ITEMS) {
  const items: GroundTruthItem[] = []
  const corpus: Corpus = { version: '', documents: [], questions: [] }
  for (const r of raw) {
    const check = input.checks.find((c) => c.id === r.id)
    // An item whose source phrase was not found on the live page is not ground truth.
    if (!check?.evidenceFound || !check.keyFound) continue
    const provenance: Provenance = r.conflict ? 'stale' : 'verified'
    const source = { name: r.agency, url: r.url, checkedAt: input.checkedAt }
    items.push({
      id: r.id, family: r.family, agency: r.agency, split: r.split, question: rendered(r.q), answer: r.s[0]!, key: r.key,
      source: { ...source, evidence: r.evidence }, provenance, ...(r.conflict ? { note: r.conflict.note } : {}),
    })
    if (r.split === 'withheld') continue
    corpus.documents.push({
      id: r.id, family: r.family, text: rendered(r.s), source, provenance, origin: 'corpus',
      ...(r.conflict ? { note: r.conflict.note } : {}),
    })
    if (r.split === 'train') {
      for (const lang of LANGS) corpus.questions.push({ id: `${r.id}:${lang}`, docId: r.id, lang, text: rendered(r.q)[lang] })
    }
  }
  corpus.version = `civic-${input.checkedAt.slice(0, 10)}-d${corpus.documents.length}-q${corpus.questions.length}`
  return { items, corpus }
}

const norm = (t: string) => t.normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim()

export class HeldOutLeakError extends Error {
  readonly code = 'HELD_OUT_LEAK'
  readonly leaked: string[]
  constructor(leaked: string[]) {
    super(`The adaptation corpus contains held-out material: ${leaked.join(', ')}`)
    this.name = 'HeldOutLeakError'
    this.leaked = leaked
  }
}

/** Intersection of held-out questions with everything adaptation can read. */
export function heldOutIntersection(corpus: Corpus, items: GroundTruthItem[]): string[] {
  const visible = new Set([
    ...corpus.questions.map((q) => norm(q.text)),
    ...corpus.documents.flatMap((d) => Object.values(d.text).map((t) => norm(t!))),
  ])
  const visibleDocs = new Set(corpus.documents.map((d) => d.id))
  const questionDocs = new Set(corpus.questions.map((q) => q.docId))
  const leaked: string[] = []
  for (const item of items) {
    if (item.split === 'train') continue
    for (const lang of LANGS) if (visible.has(norm(item.question[lang]))) leaked.push(`${item.id}:${lang}`)
    if (questionDocs.has(item.id)) leaked.push(`${item.id}:question`)
    if (item.split === 'withheld' && (visibleDocs.has(item.id) || visible.has(norm(item.answer)))) leaked.push(`${item.id}:answer`)
  }
  return leaked
}

/** Called by the adaptation layer before it reads anything. */
export function assertNoHeldOut(corpus: Corpus, items: GroundTruthItem[]): void {
  const leaked = heldOutIntersection(corpus, items)
  if (leaked.length) throw new HeldOutLeakError(leaked)
}
