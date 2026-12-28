import type { Corpus, CorpusDocument, Family, GroundTruthItem, Lang } from '@plumb/corpus'

/** How much each signal counts when matching a question to a checked statement. */
export interface MatchWeights { word: number; gram: number; coverage: number; kind: number; example: number; name: number }

export interface Artefact {
  id: string
  /** What sort of adaptation produced this, in words the interface can show. */
  kind: 'checked-statement reader'
  description: string
  adapter: 'open' | 'platform'
  corpusVersion: string
  documents: CorpusDocument[]
  examples: { docId: string; lang: Lang; text: string }[]
  weights: MatchWeights
  /** Words that signal each kind of question, learned from the training questions. */
  cues: Record<Family, Record<string, number>>
  /** For each kind of question, how many statements are needed to be sure the right one is among them. */
  contextPolicy: Record<Family, number>
  /** What each kind of answer carries besides the statement itself, induced from the corpus. */
  answerShape: Record<Family, { unit: 'naira' | 'duration' | 'count' | 'number to call' | 'instruction'; showsNote: boolean }>
  calibration: { signal: number; confidence: number }[]
  threshold: number
  training: { questions: number; correctInTraining: number; learnedParameters: number; evaluations: number }
}

export interface Candidate {
  artefact: Artefact
  correctionIds: string[]
  /** Set when the platform was tried and did not finish. */
  fallback: { from: 'platform'; reason: string } | null
  log: string[]
}

export interface AdaptOptions {
  correctionIds?: string[]
  onStep?: (step: string) => void | Promise<void>
}

export interface Adapter {
  name: 'open' | 'platform'
  propose(corpus: Corpus, evalSet: GroundTruthItem[], opts?: AdaptOptions): Promise<Candidate>
}
