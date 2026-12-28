/**
 * Runs an adaptation and puts the candidate through the gate, then stores the
 * records both interfaces start from. With ADAPTION_API_KEY set the platform
 * adapter runs and falls back by itself; without it the open adapter runs.
 *
 *   pnpm record   start the history again from an empty store
 *   pnpm adapt    add a run to the existing history
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { CORPUS, GROUND_TRUTH } from '@plumb/corpus'
import { Runtime } from '@plumb/serve'
import { MemoryBackend, Store, type StoredRecord } from '@plumb/store'
import { buildGuard, generalProvider, logRun, resultFiles, SEED } from './lib.ts'

const PATH = 'results/records.json'
const fresh = process.argv.includes('--fresh') || !existsSync(PATH)
const history = fresh ? [] : (JSON.parse(readFileSync(PATH, 'utf8')) as { records: StoredRecord[] }).records
const general = resultFiles().map((f) => f.data).filter((f) => f.arm === 'general-civic').at(-1)
if (!general) throw new Error('Measure the general model first: pnpm bench general-civic')

const store = new Store(new MemoryBackend(history))
const runtime = new Runtime({
  store, corpus: CORPUS, items: GROUND_TRUTH, general, provider: generalProvider(), seed: SEED, guard: buildGuard(),
  credentials: { ADAPTION_API_KEY: process.env.ADAPTION_API_KEY },
})
const { run, gate } = await runtime.adapt((s) => console.log(s))
const g = gate.body
writeFileSync(PATH, `${JSON.stringify({ schema: 1, records: store.all() }, null, 1)}\n`)
logRun(PATH, { runId: run.id, status: g.verdict, n: g.evaluation.n, correct: g.candidate.correct, listPriceUsd: 0, billedUsd: 0 })
console.log(`${run.body.adapter} adapter, ${run.body.artefact.id}: ${g.candidate.correct}/${g.candidate.n} against ${g.incumbent.correct}/${g.incumbent.n}, net ${g.net}, ${g.verdict}`)
console.log(`Chain: ${JSON.stringify(await store.verifyChain())}`)
