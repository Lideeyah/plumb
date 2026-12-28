import { fold, NUMBER_WORDS, words as plainWords } from '@plumb/bench'
import { LANGS, type CorpusDocument, type Family, type Lang } from '@plumb/corpus'
import type { Artefact, MatchWeights } from './types.ts'

const FAMILIES: Family[] = ['cost', 'when', 'who', 'contact', 'how']

const SPELLED: Record<Lang, Map<string, string>> = Object.fromEntries(LANGS.map((l) => [l,
  new Map([...Object.entries(NUMBER_WORDS.en), ...Object.entries(NUMBER_WORDS[l])].flatMap(([n, list]) => list.filter((w) => !/[ '-]/.test(w)).map((w) => [w, n] as const))),
])) as Record<Lang, Map<string, string>>

/** Words of a text, with spelled-out small numbers read as digits. */
function words(text: string, lang: Lang): string[] {
  return plainWords(text).map((w) => SPELLED[lang].get(w) ?? w)
}

function grams(text: string): Map<string, number> {
  const out = new Map<string, number>()
  for (const w of plainWords(text)) {
    const padded = `_${w}_`
    for (let n = 3; n <= 4; n++) for (let i = 0; i + n <= padded.length; i++) {
      const g = padded.slice(i, i + n)
      out.set(g, (out.get(g) ?? 0) + 1)
    }
  }
  return out
}
function bag(list: string[]): Map<string, number> {
  const out = new Map<string, number>()
  for (const w of list) out.set(w, (out.get(w) ?? 0) + 1)
  return out
}

interface Unit { docId: string; lang: Lang; words: Map<string, number>; grams: Map<string, number> }
type Idf = Map<string, number>

function idfOf(units: Map<string, number>[]): Idf {
  const df = new Map<string, number>()
  for (const u of units) for (const k of u.keys()) df.set(k, (df.get(k) ?? 0) + 1)
  return new Map([...df].map(([k, n]) => [k, Math.log(1 + units.length / n)]))
}
function cosine(a: Map<string, number>, b: Map<string, number>, idf: Idf, unseen: number): number {
  let dot = 0, na = 0, nb = 0
  for (const [k, v] of a) {
    const w = (1 + Math.log(v)) * (idf.get(k) ?? unseen)
    na += w * w
    const o = b.get(k)
    if (o) dot += w * (1 + Math.log(o)) * (idf.get(k) ?? unseen)
  }
  for (const [k, v] of b) { const w = (1 + Math.log(v)) * (idf.get(k) ?? unseen); nb += w * w }
  return na && nb ? dot / Math.sqrt(na * nb) : 0
}

export interface Signals { docId: string; word: number; gram: number; coverage: number; kind: number; example: number; name: number }
export interface Match { docId: string; score: number }

export function questionKind(question: string, cues: Artefact['cues']): Record<Family, number> {
  const seen = plainWords(question)
  const tokens = [...seen, ...seen.slice(1).map((w, i) => `${seen[i]} ${w}`)]
  const raw = FAMILIES.map((f) => Math.exp(tokens.reduce((s, t) => s + (cues[f][t] ?? 0), 0)))
  const total = raw.reduce((a, b) => a + b, 0)
  return Object.fromEntries(FAMILIES.map((f, i) => [f, raw[i]! / total])) as Record<Family, number>
}

/** Index over the checked statements. Rebuilt from the artefact, so the artefact stays small. */
export class StatementIndex {
  private statements: Unit[]
  private examples: Unit[]
  private wordIdf: Idf
  private gramIdf: Idf
  private kinds: Map<string, Family>
  /** Office and scheme names, read from the capitals in the statements themselves. */
  private names: Set<string>
  private docNames: Map<string, Set<string>>
  private unseenWord: number
  private unseenGram: number
  readonly docs: Map<string, CorpusDocument>

  constructor(documents: CorpusDocument[], examples: { docId: string; lang: Lang; text: string }[]) {
    this.docs = new Map(documents.map((d) => [d.id, d]))
    this.kinds = new Map(documents.map((d) => [d.id, d.family]))
    const unit = (docId: string, lang: Lang, text: string): Unit => ({ docId, lang, words: bag(words(text, lang)), grams: grams(text) })
    this.statements = documents.flatMap((d) => LANGS.flatMap((l) => (d.text[l] ? [unit(d.id, l, d.text[l]!)] : [])))
    this.examples = examples.map((e) => unit(e.docId, e.lang, e.text))
    this.wordIdf = idfOf(this.statements.map((u) => u.words))
    this.gramIdf = idfOf(this.statements.map((u) => u.grams))
    const capitals = (text: string) => (text.match(/\b[A-Z]{3,}\b/g) ?? []).map(fold)
    this.docNames = new Map(documents.map((d) => [d.id, new Set(Object.values(d.text).flatMap((x) => capitals(x!)))]))
    this.names = new Set([...this.docNames.values()].flatMap((s) => [...s]))
    this.unseenWord = Math.log(1 + this.statements.length)
    this.unseenGram = Math.log(1 + this.statements.length)
  }

  signals(question: string, lang: Lang, cues: Artefact['cues']): Signals[] {
    const qw = bag(words(question, lang))
    const named = [...new Set([...plainWords(question).filter((w) => this.names.has(w)), ...(question.match(/\b[A-Z]{3,}\b/g) ?? []).map(fold)])]
    const nameShare = (id: string) => (named.length ? named.filter((w) => this.docNames.get(id)!.has(w)).length / named.length : 0.5)
    const qg = grams(question)
    const kind = questionKind(question, cues)
    const best = new Map<string, Signals>()
    const total = [...qw.keys()].reduce((s, w) => s + (this.wordIdf.get(w) ?? this.unseenWord), 0) || 1
    for (const u of this.statements) {
      const word = cosine(qw, u.words, this.wordIdf, this.unseenWord)
      const gram = cosine(qg, u.grams, this.gramIdf, this.unseenGram)
      let hit = 0
      for (const w of qw.keys()) if (u.words.has(w)) hit += this.wordIdf.get(w) ?? 0
      const s = best.get(u.docId) ?? { docId: u.docId, word: 0, gram: 0, coverage: 0, kind: kind[this.kinds.get(u.docId)!], example: 0, name: nameShare(u.docId) }
      s.word = Math.max(s.word, word); s.gram = Math.max(s.gram, gram); s.coverage = Math.max(s.coverage, hit / total)
      best.set(u.docId, s)
    }
    for (const u of this.examples) {
      const s = best.get(u.docId)
      if (!s) continue
      const e = cosine(qg, u.grams, this.gramIdf, this.unseenGram)
      s.example = Math.max(s.example, e)
    }
    return [...best.values()]
  }
}

export function rank(signals: Signals[], w: MatchWeights): Match[] {
  return signals
    .map((s) => ({ docId: s.docId, score: Math.max(w.word * s.word + w.gram * s.gram + w.coverage * s.coverage, w.example * s.example) + w.kind * s.kind + w.name * s.name }))
    .sort((a, b) => b.score - a.score || a.docId.localeCompare(b.docId))
}

/** Strength of the best match, raised by how far it stands clear of the second. */
export const signalOf = (m: Match[]): number => (m[0]?.score ?? 0) + ((m[0]?.score ?? 0) - (m[1]?.score ?? 0))

export function confidenceOf(signal: number, calibration: Artefact['calibration']): number {
  let c = calibration[0]?.confidence ?? 0
  for (const step of calibration) if (signal >= step.signal) c = step.confidence
  return c
}

export interface Reading {
  document: CorpusDocument | null
  text: string
  lang: Lang
  confidence: number
  sure: boolean
  matches: Match[]
}

export class Reader {
  readonly artefact: Artefact
  private index: StatementIndex
  constructor(artefact: Artefact) {
    this.artefact = artefact
    this.index = new StatementIndex(artefact.documents, artefact.examples)
  }
  read(question: string, lang: Lang): Reading {
    const matches = rank(this.index.signals(question, lang, this.artefact.cues), this.artefact.weights)
    const document = matches[0] ? this.index.docs.get(matches[0].docId) ?? null : null
    const confidence = confidenceOf(signalOf(matches), this.artefact.calibration)
    const shown: Lang = document?.text[lang] ? lang : document?.text.en ? 'en' : (Object.keys(document?.text ?? {})[0] as Lang | undefined) ?? lang
    return { document, text: document?.text[shown] ?? '', lang: shown, confidence, sure: document !== null && confidence >= this.artefact.threshold, matches }
  }
  /** Statements to hand to a generative model for this question, as many as the learned policy asks for. */
  context(question: string, lang: Lang): CorpusDocument[] {
    const kind = questionKind(question, this.artefact.cues)
    const family = FAMILIES.reduce((a, b) => (kind[b] > kind[a] ? b : a))
    return this.read(question, lang).matches.slice(0, this.artefact.contextPolicy[family]).map((m) => this.index.docs.get(m.docId)!)
  }
}
