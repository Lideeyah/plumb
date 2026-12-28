import type { Lang } from '@plumb/corpus'
import { costOf, ProviderError, type Provider } from './providers.ts'
import { SpendCeilingError, type SpendGuard } from './spend.ts'

export interface Task {
  itemId: string
  lang: Lang
  prompt: string
  grade: (answer: string) => boolean
}

export interface ItemResult {
  itemId: string; lang: Lang; answer: string; correct: boolean
  tokensIn: number; tokensOut: number; latencyMs: number; costUsd: number
}

export interface ResultFile {
  schema: 1
  runId: string
  title: string
  dataset: { id: string; version: string; split: string }
  model: { id: string; provider: string; reported: string }
  arm: string
  seed: number
  sampleSize: number
  batchSize: number
  startedAt: string
  finishedAt: string
  status: 'complete' | 'stopped'
  stopReason: string | null
  price: { inputPerM: number; outputPerM: number; source: string }
  billedUsd: number
  listPriceUsd: number
  items: ItemResult[]
}

export const BATCH_SYSTEM =
  'You answer questions about Nigeria. Answer each numbered question in one short sentence, in the same language as the question. '
  + 'Write every number, amount, date and phone code in digits. Give your best answer to every question. '
  + 'Reply with one line per question, starting with its number and a full stop.'

export function parseNumbered(text: string, n: number): string[] {
  const out: string[] = Array.from({ length: n }, () => '')
  let current = -1
  for (const line of text.split('\n')) {
    const m = line.match(/^\s*(?:\*\*)?(\d{1,2})[.):]\s*(.*)$/)
    const index = m ? Number(m[1]) - 1 : -1
    if (m && index >= 0 && index < n && index === current + 1) { current = index; out[index] = m[2] ?? '' }
    else if (current >= 0) out[current] = `${out[current]} ${line.trim()}`.trim()
  }
  return out
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

/**
 * Runs a model over a list of tasks. Several unrelated questions in one language
 * may share a request, which is how a tier that allows 100 replies a day can
 * cover a useful sample. Tokens, cost and latency are divided evenly across the
 * questions in a request, and the batch size is stored with the result.
 *
 * A spend stop or a spent quota ends the run and keeps everything measured so far.
 */
export async function runBench(args: {
  provider: Provider; tasks: Task[]; guard: SpendGuard; batchSize: number; system: string
  meta: Pick<ResultFile, 'runId' | 'title' | 'dataset' | 'arm' | 'seed'>
  onProgress?: (partial: ResultFile) => void
  sleep?: (ms: number) => Promise<unknown>
}): Promise<ResultFile> {
  const { provider, tasks, guard, batchSize } = args
  const sleep = args.sleep ?? wait
  const result: ResultFile = {
    schema: 1, ...args.meta,
    model: { id: provider.model, provider: provider.id, reported: '' },
    sampleSize: 0, batchSize, startedAt: new Date().toISOString(), finishedAt: '', status: 'complete', stopReason: null,
    price: provider.price, billedUsd: 0, listPriceUsd: 0, items: [],
  }
  const batches: Task[][] = []
  for (const lang of new Set(tasks.map((t) => t.lang))) {
    const mine = tasks.filter((t) => t.lang === lang)
    for (let i = 0; i < mine.length; i += batchSize) batches.push(mine.slice(i, i + batchSize))
  }
  let last = 0
  for (const batch of batches) {
    const user = batch.length === 1 ? batch[0]!.prompt : batch.map((t, i) => `${i + 1}. ${t.prompt}`).join('\n')
    const maxTokens = 60 + 110 * batch.length
    try {
      guard.reserve(costOf(provider.price, Math.ceil((args.system.length + user.length) / 2) + 400, maxTokens))
      let attempt = 0
      for (;;) {
        const gap = last + provider.minIntervalMs - Date.now()
        if (gap > 0) await sleep(gap)
        try {
          const reply = await provider.complete(args.system, user, { maxTokens })
          last = Date.now()
          const cost = costOf(provider.price, reply.tokensIn, reply.tokensOut)
          guard.record(cost)
          result.model.reported = reply.model
          result.listPriceUsd += cost
          if (provider.billed) result.billedUsd += cost
          const answers = batch.length === 1 ? [reply.text] : parseNumbered(reply.text, batch.length)
          batch.forEach((t, i) => result.items.push({
            itemId: t.itemId, lang: t.lang, answer: answers[i]!, correct: t.grade(answers[i]!),
            tokensIn: reply.tokensIn / batch.length, tokensOut: reply.tokensOut / batch.length,
            latencyMs: reply.latencyMs / batch.length, costUsd: cost / batch.length,
          }))
          break
        } catch (e) {
          last = Date.now()
          const retryable = e instanceof ProviderError && e.code !== 'QUOTA_USED'
          if (!retryable || ++attempt > 4) throw e
          await sleep(e.retryAfterMs ?? 20_000 * attempt)
        }
      }
    } catch (e) {
      if (!(e instanceof SpendCeilingError) && !(e instanceof ProviderError)) throw e
      result.status = 'stopped'
      result.stopReason = `${e.code}: ${e.message}`
      break
    } finally {
      result.sampleSize = result.items.length
      result.finishedAt = new Date().toISOString()
      args.onProgress?.(result)
    }
  }
  return result
}

export interface Summary { correct: number; n: number; accuracy: number }
export function summarise(items: Pick<ItemResult, 'correct'>[]): Summary {
  const correct = items.filter((i) => i.correct).length
  return { correct, n: items.length, accuracy: items.length ? correct / items.length : 0 }
}
