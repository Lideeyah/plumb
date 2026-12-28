import { costOf, grade, SpendCeilingError, SpendGuard, words, type Provider, type ResultFile } from '@plumb/bench'
import { questionKind, Reader, selectAdapter, type Adapter, type Artefact, type Candidate } from '@plumb/adapt'
import { LANGS, type Corpus, type CorpusDocument, type Family, type GroundTruthItem, type Lang, type Provenance } from '@plumb/corpus'
import { decide, GENERAL, indexGeneral, toGateItems, type Contender, type GateDecision, type GateItem, type GatePolicy, type GeneralResults } from '@plumb/gate'
import { sha256, type Store, type StoredRecord } from '@plumb/store'
import { PlumbError } from './errors.ts'

/**
 * The least confidence at which the closest statement is worth showing. Confidence
 * is learned: it is the share of training questions, matched this strongly, whose
 * closest statement was the right one, counting each question once with its own
 * statement in the index and once without. Below one half, the closest statement
 * is more often about something else than about the question.
 */
export const LEAD_FLOOR = 0.5

export type SlimArtefact = Omit<Artefact, 'documents' | 'examples'> & { documentIds: string[]; correctionDocuments: CorpusDocument[]; examples: Artefact['examples'] }

/** What started a run: an admitted correction, or someone pressing the button. */
export type Trigger = 'correction' | 'by hand'
export interface RunBody {
  trigger?: Trigger
  adapter: 'open' | 'platform'
  fallback: Candidate['fallback']
  artefact: SlimArtefact
  corpusVersion: string
  correctionIds: string[]
  log: string[]
  durationMs: number
}
export interface GateBody extends GateDecision { runId: string }
export interface ServingBody {
  action: 'promoted' | 'rolled-back' | 'demoted'
  from: string
  to: string
  cause: string
  gateId: string | null
}
export interface RequestBody {
  question: string
  lang: Lang
  route: 'adapted' | 'general'
  outcome: 'answered' | 'failed'
  answer: string
  answerLang: Lang
  documentId: string | null
  servedBy: string
  confidence: number
  uncertainty: number
  provenance: Provenance
  source: { name: string; url: string; checkedAt: string } | null
  note: string | null
  tokensIn: number
  tokensOut: number
  costUsd: number
  billedUsd: number
  latencyMs: number
  error: { code: string; message: string; nextAction: string } | null
}
export interface CorrectionBody { requestId: string; question: string; lang: Lang; givenAnswer: string; proposed: string; source: string | null; replaces: string | null }
export interface CorrectionStatusBody {
  correctionId: string
  status: 'admitted' | 'rejected'
  reason: string
  document: CorpusDocument | null
  check: GateItem | null
}
export interface RetirementBody { itemId: string; correctionId: string; reason: string }

export type CorrectionState = 'waiting' | 'admitted' | 'rejected' | 'in use'

/** Automatic demotion: this many of the last answers from the serving artefact were reported wrong. */
export const DEMOTION = { window: 10, reports: 3 }

export const SINGLE_SYSTEM =
  'You answer questions about Nigeria. Answer in one short sentence, in the same language as the question. '
  + 'Write every number, amount, date and phone code in digits. Give your best answer.'

const clean = (t: string) => t.normalize('NFC').replace(/\s+/g, ' ').trim()

export interface RuntimeConfig {
  store: Store
  corpus: Corpus
  items: GroundTruthItem[]
  general: ResultFile
  provider: Provider
  seed: number
  credentials?: { ADAPTION_API_KEY?: string | undefined }
  adapter?: Adapter
  policy?: GatePolicy
  guard?: SpendGuard
}

export class Runtime {
  readonly store: Store
  readonly general: GeneralResults
  readonly guard: SpendGuard
  private cfg: RuntimeConfig
  private readers = new Map<string, Reader>()

  constructor(cfg: RuntimeConfig) {
    this.cfg = cfg
    this.store = cfg.store
    this.general = indexGeneral(cfg.general)
    this.guard = cfg.guard ?? new SpendGuard(this.store.list<RequestBody>('request').reduce((s, r) => s + r.body.costUsd, 0))
  }

  // ------------------------------------------------------------ what is serving
  hydrate(slim: SlimArtefact): Artefact {
    const { documentIds, correctionDocuments, ...rest } = slim
    const wanted = new Set(documentIds)
    return { ...rest, documents: [...this.cfg.corpus.documents.filter((d) => wanted.has(d.id)), ...correctionDocuments] }
  }
  private slim(a: Artefact): SlimArtefact {
    const { documents, ...rest } = a
    return { ...rest, documentIds: documents.filter((d) => d.origin === 'corpus').map((d) => d.id), correctionDocuments: documents.filter((d) => d.origin === 'correction') }
  }
  servingId(): string { return this.store.list<ServingBody>('serving').at(-1)?.body.to ?? 'general' }
  contender(id: string): Contender {
    if (id === 'general') return GENERAL
    const run = this.store.list<RunBody>('run').find((r) => r.body.artefact.id === id)
    return run ? { id, artefact: this.hydrate(run.body.artefact) } : GENERAL
  }
  private reader(id: string): Reader | null {
    if (id === 'general') return null
    const hit = this.readers.get(id)
    if (hit) return hit
    const c = this.contender(id)
    if (!c.artefact) return null
    const reader = new Reader(c.artefact)
    this.readers.set(id, reader)
    return reader
  }

  // ------------------------------------------------------------ answering
  /** Asking twice with the same key returns the first answer and charges nothing more. */
  async ask(input: { question: string; lang: Lang; key: string; onEscalate?: () => void }): Promise<StoredRecord<RequestBody>> {
    const question = clean(input.question)
    if (!question) throw new PlumbError('EMPTY_QUESTION', 'There is no question to answer yet.', 'Type a question, then send it.')
    if (question.length > 500) throw new PlumbError('QUESTION_TOO_LONG', 'That question is too long.', 'Ask it in under 500 characters.')
    const id = `request-${(await sha256(`${input.key}|${input.lang}|${question}`)).slice(0, 16)}`
    const existing = this.store.get<RequestBody>(id)
    if (existing) return existing

    const started = performance.now()
    const servedBy = this.servingId()
    const reading = this.reader(servedBy)?.read(question, input.lang) ?? null
    const confidence = reading?.confidence ?? 0
    const base = { question, lang: input.lang, servedBy, confidence, uncertainty: 1 - confidence }
    if (reading?.sure && reading.document) {
      const d = reading.document
      return this.store.append<RequestBody>('request', {
        ...base, route: 'adapted', outcome: 'answered', answer: reading.text, answerLang: reading.lang, documentId: d.id,
        provenance: d.provenance, source: d.source, note: d.note ?? null,
        tokensIn: 0, tokensOut: 0, costUsd: 0, billedUsd: 0, latencyMs: Math.round((performance.now() - started) * 100) / 100, error: null,
      }, { id })
    }

    input.onEscalate?.()
    const { provider } = this.cfg
    const general = { ...base, route: 'general' as const, answerLang: input.lang, documentId: null, source: null, note: null, provenance: 'unverified' as const }
    try {
      this.guard.reserve(costOf(provider.price, SINGLE_SYSTEM.length + question.length + 400, 300))
      const reply = await provider.complete(SINGLE_SYSTEM, question, { maxTokens: 300 })
      const cost = costOf(provider.price, reply.tokensIn, reply.tokensOut)
      this.guard.record(cost)
      return this.store.append<RequestBody>('request', {
        ...general, outcome: 'answered', answer: clean(reply.text), tokensIn: reply.tokensIn, tokensOut: reply.tokensOut,
        costUsd: cost, billedUsd: provider.billed ? cost : 0, latencyMs: Math.round(performance.now() - started), error: null,
      }, { id })
    } catch (e) {
      const error = e instanceof SpendCeilingError
        ? new PlumbError('SPEND_CEILING', 'Outside answers are switched off because the spending limit was reached.', 'Ask about a topic we have already checked.')
        : new PlumbError('GENERAL_UNREACHABLE', 'I have no checked answer for this, and could not get one from outside just now.', 'Wait a minute and ask again, or contact the office directly.')
      return this.store.append<RequestBody>('request', {
        ...general, outcome: 'failed', answer: '', tokensIn: 0, tokensOut: 0, costUsd: 0, billedUsd: 0,
        latencyMs: Math.round(performance.now() - started), error: error.toJSON(),
      })
    }
  }

  /** The nearest checked statement, offered as a lead when nothing was matched with enough certainty. Null when even the nearest is too far off. */
  closest(question: string, lang: Lang, floor = LEAD_FLOOR) {
    const id = this.servingId()
    const r = (this.reader(id) ?? this.reader(this.store.list<RunBody>('run').at(-1)?.body.artefact.id ?? 'general'))?.read(clean(question), lang)
    return r?.document && r.confidence >= floor ? { text: r.text, lang: r.lang, document: r.document, confidence: r.confidence } : null
  }

  // ------------------------------------------------------------ corrections
  async correct(input: { requestId: string; proposed: string; source?: string }): Promise<StoredRecord<CorrectionBody>> {
    const request = this.store.get<RequestBody>(input.requestId)
    if (!request) throw new PlumbError('UNKNOWN_ANSWER', 'We could not find the answer you are correcting.', 'Ask the question again, then correct the new answer.')
    const proposed = clean(input.proposed)
    if (!proposed) throw new PlumbError('EMPTY_CORRECTION', 'The correct answer is empty.', 'Write what the answer should be.')
    const id = `correction-${(await sha256(`${input.requestId}|${proposed}`)).slice(0, 16)}`
    const record = await this.store.append<CorrectionBody>('correction', {
      requestId: request.id, question: request.body.question, lang: request.body.lang, givenAnswer: request.body.answer,
      proposed, source: clean(input.source ?? '') || null, replaces: request.body.documentId,
    }, { id })
    await this.demoteIfDegraded()
    return record
  }

  correctionState(id: string): CorrectionState {
    const status = this.store.list<CorrectionStatusBody>('correction-status').find((s) => s.body.correctionId === id)
    if (!status) return 'waiting'
    if (status.body.status === 'rejected') return 'rejected'
    const serving = this.contender(this.servingId()).artefact
    return serving?.documents.some((d) => d.id === id) ? 'in use' : 'admitted'
  }

  private open(id: string): StoredRecord<CorrectionBody> {
    const c = this.store.get<CorrectionBody>(id)
    if (!c) throw new PlumbError('UNKNOWN_CORRECTION', 'That correction does not exist.', 'Refresh the queue and pick another.')
    if (this.correctionState(id) !== 'waiting') throw new PlumbError('ALREADY_DECIDED', 'That correction has already been decided.', 'Pick one that is still waiting.')
    return c
  }

  async reject(id: string, reason: string) {
    this.open(id)
    return this.store.append<CorrectionStatusBody>('correction-status', { correctionId: id, status: 'rejected', reason: clean(reason) || 'Not confirmed by a source', document: null, check: null })
  }

  /**
   * Admission needs three things a submitter cannot supply by accident: a source
   * a reviewer opened, the words a right answer must contain, and the same
   * question asked differently. The last one goes to the gate and is never shown
   * to adaptation, so an admitted correction is tested, not assumed.
   */
  async admit(id: string, input: { sourceName: string; sourceUrl: string; statement: string; mustContain: string; checkQuestion: string; checkLang?: Lang }) {
    const c = this.open(id)
    let url: URL
    try { url = new URL(input.sourceUrl.trim()) } catch { throw new PlumbError('SOURCE_NEEDED', 'A correction needs the address of the page that proves it.', 'Paste the full web address, starting with https.') }
    if (!/^https?:$/.test(url.protocol)) throw new PlumbError('SOURCE_NEEDED', 'The source must be a web page.', 'Paste the full web address, starting with https.')
    const statement = clean(input.statement) || c.body.proposed
    const must = clean(input.mustContain)
    if (!must) throw new PlumbError('KEY_NEEDED', 'Say what a right answer must contain.', 'Enter the number, amount, date or name that makes it right.')
    const key = answerKey(must)
    if (!grade(statement, key, c.body.lang)) throw new PlumbError('KEY_NOT_IN_ANSWER', `The statement does not contain "${must}".`, 'Change the statement or the words it must contain.')
    const check = clean(input.checkQuestion)
    if (!check) throw new PlumbError('CHECK_QUESTION_NEEDED', 'Ask the same thing in different words, so the fix can be tested.', 'Write the question another way.')
    if (words(check).join(' ') === words(c.body.question).join(' ')) throw new PlumbError('CHECK_QUESTION_SAME', 'The check question repeats the original question.', 'Use different words for the same question.')

    const lang = c.body.lang
    const serving = this.contender(this.servingId()).artefact
    const cues = serving?.cues ?? null
    const kinds = cues ? questionKind(c.body.question, cues) : null
    const family = kinds ? (Object.keys(kinds) as Family[]).reduce((a, b) => (kinds[b] > kinds[a] ? b : a)) : 'how'
    const document: CorpusDocument = {
      id, family, text: { [lang]: statement }, provenance: 'verified', origin: 'correction',
      source: { name: clean(input.sourceName) || url.hostname, url: url.href, checkedAt: new Date().toISOString() },
    }
    const item: GateItem = { id, key, questions: { [input.checkLang ?? lang]: check }, origin: 'check-question' }
    const record = await this.store.append<CorrectionStatusBody>('correction-status', { correctionId: id, status: 'admitted', reason: 'Confirmed against its source', document, check: item })

    // Once a held-out question's answer has been taught, it can no longer measure anything.
    for (const it of this.cfg.items.filter((x) => x.split !== 'train')) {
      const same = LANGS.some((l) => overlap(it.question[l], c.body.question) >= 0.6) && grade(statement, it.key, lang)
      if (same || it.id === c.body.replaces) {
        await this.store.append<RetirementBody>('retirement', { itemId: it.id, correctionId: id, reason: it.id === c.body.replaces ? 'Its statement was replaced by this correction' : 'This correction teaches its answer' }, { id: `retirement-${it.id}` })
      }
    }
    return record
  }

  // ------------------------------------------------------------ adaptation
  /** The corpus as it stands now: checked statements, less any replaced, plus admitted corrections. */
  currentCorpus(): { corpus: Corpus; correctionIds: string[] } {
    const admitted = this.store.list<CorrectionStatusBody>('correction-status').filter((s) => s.body.status === 'admitted')
    const replaced = new Set(admitted.map((s) => this.store.get<CorrectionBody>(s.body.correctionId)!.body.replaces).filter((x): x is string => x !== null))
    const base = this.cfg.corpus
    const ids = admitted.map((s) => s.body.correctionId)
    return {
      correctionIds: ids,
      corpus: {
        version: ids.length ? `${base.version}+c${ids.length}` : base.version,
        documents: [...base.documents, ...admitted.map((s) => s.body.document!)].filter((d) => !replaced.has(d.id)),
        questions: [
          ...base.questions,
          ...admitted.map((s) => { const c = this.store.get<CorrectionBody>(s.body.correctionId)!; return { id: `${c.id}:${c.body.lang}`, docId: c.id, lang: c.body.lang, text: c.body.question } }),
        ].filter((q) => !replaced.has(q.docId)),
      },
    }
  }

  gateItems(): GateItem[] {
    const retired = new Set(this.store.list<RetirementBody>('retirement').map((r) => r.body.itemId))
    const { corpus } = this.currentCorpus()
    const live = new Set(corpus.documents.map((d) => d.id))
    const checks = this.store.list<CorrectionStatusBody>('correction-status').flatMap((s) => (s.body.check && live.has(s.body.check.id) ? [s.body.check] : []))
    return [...toGateItems(this.cfg.items).filter((i) => !retired.has(i.id)), ...checks]
  }

  /** Admitted corrections that no run has included yet. */
  pending(): string[] {
    const tried = new Set(this.store.list<RunBody>('run').flatMap((r) => r.body.correctionIds))
    return this.currentCorpus().correctionIds.filter((id) => !tried.has(id))
  }
  /** The run an admission sets off. It does nothing when every admitted correction has already had its run. */
  async adaptPending(onStep?: (step: string) => void | Promise<void>) {
    return this.pending().length ? this.adapt(onStep, 'correction') : null
  }

  /** Adapt, then let the gate decide. A refused candidate is recorded like any other. */
  async adapt(onStep?: (step: string) => void | Promise<void>, trigger: Trigger = 'by hand') {
    const started = performance.now()
    const { corpus, correctionIds } = this.currentCorpus()
    const retired = new Set(this.store.list<RetirementBody>('retirement').map((r) => r.body.itemId))
    const evalSet = this.cfg.items.filter((i) => i.split !== 'train' && !retired.has(i.id))
    const adapter = this.cfg.adapter ?? selectAdapter(this.cfg.credentials ?? {})
    const candidate = await adapter.propose(corpus, evalSet, { correctionIds, ...(onStep ? { onStep } : {}) })
    const run = await this.store.append<RunBody>('run', {
      trigger,
      adapter: candidate.fallback ? 'open' : adapter.name, fallback: candidate.fallback, artefact: this.slim(candidate.artefact),
      corpusVersion: corpus.version, correctionIds, log: candidate.log, durationMs: Math.round(performance.now() - started),
    })
    await onStep?.('Putting the candidate through the gate')
    const gate = await this.gate(run.id, { id: candidate.artefact.id, artefact: candidate.artefact })
    return { run, gate }
  }

  async gate(runId: string, candidate: Contender) {
    const from = this.servingId()
    const decision = decide({
      candidate, incumbent: this.contender(from), items: this.gateItems(), general: this.general,
      dataset: 'plumb-civic, held out', version: this.currentCorpus().corpus.version, seed: this.cfg.seed, ...(this.cfg.policy ? { policy: this.cfg.policy } : {}),
    })
    const record = await this.store.append<GateBody>('gate', { ...decision, runId })
    if (decision.verdict === 'passed') {
      await this.store.append<ServingBody>('serving', { action: 'promoted', from, to: candidate.id, cause: `Won the gate by ${decision.net} net`, gateId: record.id })
    }
    return record
  }

  /** What was serving before the current artefact was promoted. */
  previousId(): string | null {
    const current = this.servingId()
    if (current === 'general') return null
    return this.store.list<ServingBody>('serving').findLast((s) => s.body.action === 'promoted' && s.body.to === current)?.body.from ?? null
  }

  async rollBack(cause: string, action: 'rolled-back' | 'demoted' = 'rolled-back') {
    const to = this.previousId()
    if (to === null) throw new PlumbError('NOTHING_TO_ROLL_BACK', 'Nothing has been promoted, so there is nothing to roll back.', 'Run an adaptation first.')
    return this.store.append<ServingBody>('serving', { action, from: this.servingId(), to, cause: clean(cause) || 'No reason given', gateId: null })
  }

  /** Live check. Reports a reviewer has rejected do not count against the artefact. */
  health() {
    const current = this.servingId()
    const since = this.store.list<ServingBody>('serving').at(-1)?.seq ?? 0
    const recent = this.store.list<RequestBody>('request').filter((r) => r.seq > since && r.body.servedBy === current && r.body.route === 'adapted').slice(-DEMOTION.window)
    const ids = new Set(recent.map((r) => r.id))
    const reported = new Set(this.store.list<CorrectionBody>('correction').filter((c) => ids.has(c.body.requestId) && this.correctionState(c.id) !== 'rejected').map((c) => c.body.requestId))
    return { answers: recent.length, reported: reported.size, ...DEMOTION }
  }
  private async demoteIfDegraded() {
    if (this.servingId() === 'general') return null
    const h = this.health()
    if (h.reported < h.reports) return null
    return this.rollBack(`${h.reported} of the last ${h.answers} answers were reported wrong`, 'demoted')
  }

  // ------------------------------------------------------------ measured traffic
  traffic() {
    const requests = this.store.list<RequestBody>('request')
    const answered = requests.filter((r) => r.body.outcome === 'answered')
    const by = (route: 'adapted' | 'general', list = answered) => {
      const mine = list.filter((r) => r.body.route === route)
      const n = mine.length
      const mean = (f: (b: RequestBody) => number) => (n ? mine.reduce((s, r) => s + f(r.body), 0) / n : null)
      return { n, costPerTaskUsd: mean((b) => b.costUsd), tokensPerTask: mean((b) => b.tokensIn + b.tokensOut), latencyMs: mean((b) => b.latencyMs) }
    }
    return {
      total: requests.length, failed: requests.length - answered.length,
      escalated: requests.filter((r) => r.body.route === 'general').length,
      adapted: by('adapted'), general: by('general'),
      byLang: LANGS.map((lang) => { const mine = answered.filter((r) => r.body.lang === lang); return { lang, n: mine.length, adapted: by('adapted', mine), general: by('general', mine) } }),
    }
  }
}

function overlap(a: string, b: string): number {
  const x = new Set(words(a)), y = new Set(words(b))
  if (!x.size || !y.size) return 0
  return [...x].filter((w) => y.has(w)).length / Math.min(x.size, y.size)
}

/** Turns what a reviewer typed into an answer key. */
export function answerKey(must: string): string {
  const digits = must.replace(/[\s,\-+*#₦()]/g, '')
  if (/^\d+(\.\d+)?$/.test(digits)) return /₦|,|\./.test(must) || digits.length < 3 ? `num:${digits}` : `num:${digits}|tel:${digits}`
  return `text:${must.replace(/[|&]/g, ' ')}`
}
