/**
 * pnpm bench <arm>
 *   general-civic     general model, closed book, civic held-out questions, five languages
 *   general-afrimmlu  general model, AfriMMLU control, four languages
 */
import { mkdirSync } from 'node:fs'
import { BATCH_SYSTEM, runBench, summarise, type Task } from '@plumb/bench'
import { CORPUS, LANGS } from '@plumb/corpus'
import { afriMmluTasks, buildGuard, civicTasks, generalProvider, logRun, saveResult, SEED } from './lib.ts'

const arm = process.argv[2] ?? 'general-civic'
const CHOICE_SYSTEM =
  'Answer each numbered multiple-choice question with the letter of the correct option only. '
  + 'Reply with one line per question: its number, a full stop, then A, B, C or D.'
const arms: Record<string, () => { title: string; dataset: { id: string; version: string; split: string }; tasks: Task[]; system: string }> = {
  'general-civic': () => ({
    title: 'General model, closed book, on Nigerian civic procedure',
    dataset: { id: 'plumb-civic', version: CORPUS.version, split: 'heldout+withheld' }, tasks: civicTasks(), system: BATCH_SYSTEM,
  }),
  'general-afrimmlu': () => ({
    title: 'General model on AfriMMLU, the general-knowledge control',
    dataset: { id: 'masakhane/afrimmlu', version: '96f247619673906ae4c321a3232afc67b98ea57e', split: 'test, mathematics excluded' },
    tasks: afriMmluTasks(30), system: CHOICE_SYSTEM,
  }),
}
const chosen = arms[arm]
if (!chosen) throw new Error(`Unknown arm "${arm}". Choose one of: ${Object.keys(arms).join(', ')}`)
const { tasks, system, ...meta } = chosen()
mkdirSync('results/runs', { recursive: true })
const runId = `${new Date().toISOString().slice(0, 16).replace(/[-:]/g, '')}-${arm}`
const result = await runBench({
  provider: generalProvider(), tasks, guard: buildGuard(), batchSize: 5, system,
  meta: { runId, arm, seed: SEED, ...meta },
  onProgress: (r) => { saveResult(r); const s = summarise(r.items); console.log(`${r.items.at(-1)?.lang ?? '-'} ${s.correct}/${s.n} of ${tasks.length}`) },
})
const path = saveResult(result)
const total = summarise(result.items)
logRun(path, { runId, status: result.status, n: total.n, correct: total.correct, listPriceUsd: result.listPriceUsd, billedUsd: result.billedUsd })
console.log(result.status, result.stopReason ?? '')
for (const lang of LANGS) { const s = summarise(result.items.filter((i) => i.lang === lang)); if (s.n) console.log(lang, `${s.correct}/${s.n}`) }
