/**
 * pnpm bench <arm>
 *   general-civic     general model, closed book, civic held-out questions, five languages
 *   general-afrimmlu  general model, AfriMMLU control, four languages
 *   general-single    general model, one question to a request, on the askings the adapted artefact answers alone
 *   small-civic       a 1B open-weight model running locally, closed book
 *   small-context     the same model, given the statements the adapted artefact chooses
 *   reader-civic      the adapted artefact on its own, passing nothing on
 */
import { mkdirSync } from 'node:fs'
import { openAdapter, Reader } from '@plumb/adapt'
import { BATCH_SYSTEM, grade, openAiCompatible, runBench, summarise, type Provider, type ResultFile, type Task } from '@plumb/bench'
import { CORPUS, GROUND_TRUTH, LANGS } from '@plumb/corpus'
import { SINGLE_SYSTEM } from '@plumb/serve'
import { afriMmluTasks, buildGuard, civicTasks, generalProvider, HELD_OUT, logRun, saveResult, SEED } from './lib.ts'

const arm = process.argv[2] ?? 'general-civic'
const CHOICE_SYSTEM =
  'Answer each numbered multiple-choice question with the letter of the correct option only. '
  + 'Reply with one line per question: its number, a full stop, then A, B, C or D.'
const civic = { id: 'plumb-civic', version: CORPUS.version, split: 'heldout+withheld' }
const local = (): Provider => openAiCompatible({
  id: 'local', label: 'The local small model', model: process.env.PLUMB_SMALL_MODEL ?? 'gemma-3-1b-it-Q4_K_M', url: process.env.PLUMB_SMALL_URL ?? 'http://127.0.0.1:8099/v1/chat/completions',
  billed: false, price: { inputPerM: 0, outputPerM: 0, source: 'Open weights run on local hardware, so there is no list price' },
})
const reader = async () => new Reader((await openAdapter.propose(CORPUS, GROUND_TRUTH)).artefact)
interface Arm { title: string; dataset: { id: string; version: string; split: string }; tasks: Task[]; system: string; batchSize?: number; provider?: Provider }
const arms: Record<string, () => Arm | Promise<Arm>> = {
  'general-single': async () => {
    const r = await reader()
    return {
      title: 'General model asked one question at a time, where the adapted artefact answers alone', dataset: civic, batchSize: 1, system: SINGLE_SYSTEM,
      tasks: civicTasks().filter((t) => r.read(t.prompt, t.lang).sure),
    }
  },
  'small-civic': () => ({ title: 'Small open model, closed book, on Nigerian civic procedure', dataset: civic, tasks: civicTasks(), system: SINGLE_SYSTEM, batchSize: 1, provider: local() }),
  'small-context': async () => {
    const r = await reader()
    return {
      title: 'The same small open model, given the statements the adapted artefact chooses', dataset: civic, batchSize: 1, provider: local(),
      system: `${SINGLE_SYSTEM} Checked statements are listed above the question. Use the one that answers it.`,
      tasks: civicTasks().map((t) => ({ ...t, prompt: `${r.context(t.prompt, t.lang).map((d) => `- ${d.text[t.lang] ?? d.text.en}`).join('\n')}\n\n${t.prompt}` })),
    }
  },
  'general-civic': () => ({
    title: 'General model, closed book, on Nigerian civic procedure',
    dataset: civic, tasks: civicTasks(), system: BATCH_SYSTEM,
  }),
  'general-afrimmlu': () => ({
    title: 'General model on AfriMMLU, the general-knowledge control',
    dataset: { id: 'masakhane/afrimmlu', version: '96f247619673906ae4c321a3232afc67b98ea57e', split: 'test, mathematics excluded' },
    tasks: afriMmluTasks(30), system: CHOICE_SYSTEM,
  }),
}
mkdirSync('results/runs', { recursive: true })
const runId = `${new Date().toISOString().slice(0, 16).replace(/[-:]/g, '')}-${arm}`

async function readerArm(): Promise<ResultFile & { artefactId: string; threshold: number }> {
  const r = await reader()
  const startedAt = new Date().toISOString()
  const items = civicTasks().map((t) => {
    const at = performance.now()
    const x = r.read(t.prompt, t.lang)
    const key = HELD_OUT.find((i) => i.id === t.itemId)!.key
    return {
      itemId: t.itemId, lang: t.lang, answer: x.text, correct: x.document?.id === t.itemId && grade(x.text, key, t.lang),
      tokensIn: 0, tokensOut: 0, latencyMs: performance.now() - at, costUsd: 0, confidence: x.confidence, sure: x.sure,
    }
  })
  return {
    schema: 1, runId, title: 'The adapted artefact on its own', arm, dataset: civic, seed: SEED, batchSize: 1, sampleSize: items.length,
    model: { id: r.artefact.id, provider: 'in process', reported: r.artefact.id }, startedAt, finishedAt: new Date().toISOString(), status: 'complete', stopReason: null,
    price: { inputPerM: 0, outputPerM: 0, source: 'Runs in process and uses no model tokens' }, billedUsd: 0, listPriceUsd: 0, items, artefactId: r.artefact.id, threshold: r.artefact.threshold,
  }
}

async function modelArm(): Promise<ResultFile> {
  const make = arms[arm]
  if (!make) throw new Error(`Unknown arm "${arm}". Choose one of: ${[...Object.keys(arms), 'reader-civic'].join(', ')}`)
  const { tasks, system, batchSize = 5, provider = generalProvider(), ...meta } = await make()
  return runBench({
    provider, tasks, guard: buildGuard(), batchSize, system, meta: { runId, arm, seed: SEED, ...meta },
    onProgress: (r) => { saveResult(r); const s = summarise(r.items); if (s.n % 5 === 0) console.log(`${r.items.at(-1)?.lang ?? '-'} ${s.correct}/${s.n} of ${tasks.length}`) },
  })
}

const result = arm === 'reader-civic' ? await readerArm() : await modelArm()
const path = saveResult(result)
const total = summarise(result.items)
logRun(path, { runId, status: result.status, n: total.n, correct: total.correct, listPriceUsd: result.listPriceUsd, billedUsd: result.billedUsd })
console.log(result.status, result.stopReason ?? '')
for (const lang of LANGS) { const s = summarise(result.items.filter((i) => i.lang === lang)); if (s.n) console.log(lang, `${s.correct}/${s.n}`) }
