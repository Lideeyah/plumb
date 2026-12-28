import { assertNoHeldOut, LANGS, type Corpus } from '@plumb/corpus'
import { openAdapter } from './open.ts'
import type { Adapter } from './types.ts'

/**
 * The Adaption platform adapter.
 *
 * Endpoints, field names and statuses are taken from the published reference at
 * docs.adaptionlabs.ai, read on 2026-12-28:
 *   POST /datasets, GET /datasets/{id}/status, POST /datasets/{id}/adapt,
 *   GET /datasets/{id}/download, POST /autoscientist, GET /autoscientist/{id}
 * The reference does not document how a trained checkpoint is served, so the
 * checkpoint is recorded with the run and the shaped corpus is what gets served.
 */
const BASE = 'https://api.prod.adaptionlabs.ai/api/v1'

export interface PlatformConfig {
  apiKey: string
  fetchImpl?: typeof fetch
  baseUrl?: string
  pollMs?: number
  timeoutMs?: number
}

export class PlatformError extends Error {
  readonly code = 'PLATFORM_FAILED'
  constructor(message: string) { super(message); this.name = 'PlatformError' }
}

export function platformAdapter(cfg: PlatformConfig): Adapter {
  const base = cfg.baseUrl ?? BASE
  const doFetch = cfg.fetchImpl ?? fetch
  const pollMs = cfg.pollMs ?? 10_000
  const timeoutMs = cfg.timeoutMs ?? 3_600_000
  const headers = { authorization: `Bearer ${cfg.apiKey}`, 'content-type': 'application/json' }

  async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
    let res: Response
    try {
      res = await doFetch(`${base}${path}`, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}) })
    } catch (e) { throw new PlatformError(`${method} ${path} could not be reached: ${(e as Error).message}`) }
    if (!res.ok) throw new PlatformError(`${method} ${path} answered with HTTP ${res.status}`)
    return await res.json() as T
  }
  async function until<T>(read: () => Promise<T>, done: (v: T) => boolean, failed: (v: T) => string | null): Promise<T> {
    const deadline = Date.now() + timeoutMs
    for (;;) {
      const v = await read()
      const why = failed(v)
      if (why) throw new PlatformError(why)
      if (done(v)) return v
      if (Date.now() > deadline) throw new PlatformError('The platform run did not finish in time')
      await new Promise((r) => setTimeout(r, pollMs))
    }
  }

  return {
    name: 'platform',
    async propose(corpus, evalSet, opts = {}) {
      const log: string[] = []
      const step = async (s: string) => { log.push(s); await opts.onStep?.(s) }
      try {
        assertNoHeldOut(corpus, evalSet)
        await step('Uploading the corpus to Adaptive Data')
        type Status = { status: string; row_count: number | null; error_data?: { message?: string } | null }
        const rows = corpus.documents.flatMap((d) => LANGS.flatMap((l) => {
          const q = corpus.questions.find((x) => x.docId === d.id && x.lang === l)?.text
          return d.text[l] ? [JSON.stringify({ prompt: q ?? `${d.source.name}: ${d.id}`, completion: d.text[l], doc_id: d.id, lang: l })] : []
        })).join('\n')
        const created = await call<{ dataset_id: string; upload_instructions?: { url: string; method: string; s3_key: string } }>(
          'POST', '/datasets', { source: { name: corpus.version, file_format: 'jsonl' } })
        if (!created.upload_instructions) throw new PlatformError('No upload address was returned')
        const put = await doFetch(created.upload_instructions.url, { method: created.upload_instructions.method, body: rows })
        if (!put.ok) throw new PlatformError(`The corpus upload answered with HTTP ${put.status}`)
        await call('POST', `/datasets/${created.dataset_id}/upload/complete`, { s3_key: created.upload_instructions.s3_key })
        const read = () => call<Status>('GET', `/datasets/${created.dataset_id}/status`)
        const failed = (s: Status) => (s.status === 'failed' ? s.error_data?.message ?? 'The platform reported a failed dataset' : null)
        await until(read, (s) => s.row_count !== null, failed)

        await step('Shaping the corpus with Adaptive Data')
        await call('POST', `/datasets/${created.dataset_id}/adapt`, {
          column_mapping: { prompt: 'prompt', completion: 'completion' }, training_type: 'instruction_dataset',
          recipe_specification: { recipes: { prompt_rephrase: true, deduplication: true } },
          brand_controls: { hallucination_mitigation: true },
        })
        await until(read, (s) => s.status === 'succeeded', failed)

        await step('Running AutoScientist')
        type Run = { id: string; status: string; best_win_rate: number | null; error?: unknown }
        const run = await call<Run>('POST', '/autoscientist', { dataset_id: created.dataset_id, max_iterations: 3 })
        const finished = await until(() => call<Run>('GET', `/autoscientist/${run.id}`), (r) => r.status === 'succeeded',
          (r) => (r.status === 'failed' || r.status === 'cancelled' ? `AutoScientist run ${r.status}` : null))

        await step('Pulling the shaped corpus')
        const res = await doFetch(`${base}/datasets/${created.dataset_id}/download?fileFormat=jsonl`, { headers })
        if (!res.ok) throw new PlatformError(`The download answered with HTTP ${res.status}`)
        const shaped = (await res.text()).trim().split('\n').map((l) => JSON.parse(l) as Record<string, unknown>)
        // Only new phrasings of a question are taken. A statement is never replaced
        // by generated text, because generated text must not become ground truth.
        const known = new Set(corpus.documents.map((d) => d.id))
        const extra = shaped.flatMap((r, i) => {
          const prompt = r.enhanced_prompt ?? r.prompt
          const lang = LANGS.find((l) => l === r.lang)
          return typeof prompt === 'string' && lang && typeof r.doc_id === 'string' && known.has(r.doc_id)
            ? [{ id: `platform-${i}`, docId: r.doc_id, lang, text: prompt }] : []
        })
        const shapedCorpus: Corpus = { ...corpus, version: `${corpus.version}+platform`, questions: [...corpus.questions, ...extra] }
        const built = await openAdapter.propose(shapedCorpus, evalSet, { ...opts, onStep: step })
        return {
          ...built, log,
          artefact: { ...built.artefact, adapter: 'platform', description: `${built.artefact.description} Question phrasings were shaped by Adaptive Data; AutoScientist run ${run.id} finished with a win rate of ${finished.best_win_rate ?? 'unknown'}.` },
        }
      } catch (e) {
        const reason = (e as Error).message
        await step(`The platform did not finish (${reason}). Continuing with the open adapter`)
        const built = await openAdapter.propose(corpus, evalSet, { ...opts, onStep: step })
        return { ...built, log, fallback: { from: 'platform', reason } }
      }
    },
  }
}
