export const LANGS = ['en', 'pcm', 'yo', 'ig', 'ha'] as const
export type Lang = (typeof LANGS)[number]
export type Rendered = Record<Lang, string>

export type Split = 'train' | 'heldout' | 'withheld'
export type Family = 'cost' | 'when' | 'who' | 'contact' | 'how'
/** `stale` means another official page still publishes a different figure, or the check is old. */
export type Provenance = 'verified' | 'stale' | 'unverified'

export interface RawItem {
  id: string
  family: Family
  agency: string
  split: Split
  url: string
  /** A short phrase the source page contained when it was checked. */
  evidence: string
  /** Answer key. See bench/grade.ts for the grammar. */
  key: string
  conflict?: { url: string; evidence: string; note: string }
  s: string[]
  q: string[]
}

export interface SourceCheck {
  id: string
  url: string
  evidenceFound: boolean
  keyFound: boolean
  conflictFound: boolean | null
  httpStatus: number
}

export interface GroundTruthItem {
  id: string
  family: Family
  agency: string
  split: Split
  question: Rendered
  answer: string
  key: string
  source: { name: string; url: string; checkedAt: string; evidence: string }
  provenance: Provenance
  note?: string
}

/** What the adaptation layer is allowed to read. */
export interface CorpusDocument {
  id: string
  family: Family
  text: Partial<Rendered>
  source: { name: string; url: string; checkedAt: string }
  provenance: Provenance
  note?: string
  origin: 'corpus' | 'correction'
}

export interface TrainingQuestion {
  id: string
  docId: string
  lang: Lang
  text: string
}

export interface Corpus {
  version: string
  documents: CorpusDocument[]
  questions: TrainingQuestion[]
}
