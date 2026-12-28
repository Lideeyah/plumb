/** Writes the results tables in the documents from the stored result files. `--check` only compares. */
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { classify, countEffects, summarise, wilson, type ResultFile } from '@plumb/bench'
import { CORPUS, GROUND_TRUTH, LANGS } from '@plumb/corpus'
import { evaluate, GENERAL, indexGeneral, toGateItems } from '@plumb/gate'
import { LEAD_FLOOR, Runtime, type GateBody, type RunBody } from '@plumb/serve'
import { MemoryBackend, Store, type StoredRecord } from '@plumb/store'
import { resultFiles, SEED } from './lib.ts'
import type { Trial } from './threshold-trial.ts'

type ReaderFile = Omit<ResultFile, 'items'> & { items: (ResultFile['items'][number] & { sure: boolean })[]; threshold: number }
const NAME = { en: 'English', pcm: 'Pidgin', yo: 'Yoruba', ig: 'Igbo', ha: 'Hausa' }
const files = resultFiles()
const latest = (arm: string) => files.filter((f) => f.data.arm === arm && f.data.sampleSize > 0).at(-1)?.data
const pct = (rows: { correct: boolean }[]) => { const s = summarise(rows); return `${(s.accuracy * 100).toFixed(1)}% (${s.correct} of ${s.n})` }
const span = (rows: { correct: boolean }[]) => { const s = summarise(rows); return wilson(s.correct, s.n).map((v) => `${(v * 100).toFixed(1)}%`).join(' to ') }
const table = (head: string[], rows: string[][]) => [head, head.map(() => '---'), ...rows].map((r) => `| ${r.join(' | ')} |`).join('\n')

export function report(): Record<string, string> {
  const civic = latest('general-civic')!, control = latest('general-afrimmlu'), bare = latest('small-civic')!, fed = latest('small-context')!, single = latest('general-single')
  const reader = latest('reader-civic') as unknown as { items: (ResultFile['items'][number] & { sure: boolean })[] }
  const records = (JSON.parse(readFileSync('results/records.json', 'utf8')) as { records: StoredRecord[] }).records
  const gate = records.filter((r) => r.kind === 'gate').at(-1) as StoredRecord<GateBody>, run = records.find((r) => r.id === gate.body.runId) as StoredRecord<RunBody>
  const runtime = new Runtime({ store: new Store(new MemoryBackend(records)), corpus: CORPUS, items: GROUND_TRUTH, general: civic, provider: undefined as never, seed: SEED })
  const items = toGateItems(GROUND_TRUTH), index = indexGeneral(civic)
  const plumb = evaluate(runtime.contender(run.body.artefact.id), items, index), alone = evaluate(GENERAL, items, index)
  const split = new Map(GROUND_TRUTH.map((i) => [i.id, i.split]))
  const outside = reader.items.filter((r) => split.get(r.itemId) === 'withheld')
  const effects = countEffects(classify(civic.items)), total = Object.values(effects).reduce((a, b) => a + b, 0)
  const tax = JSON.parse(readFileSync('results/token-tax.json', 'utf8')) as { rows: { tokeniser: string; lang: keyof typeof NAME; corpus: string; pairs: number; multiplier: number; perWordMultiplier: number; published: number | null }[] }
  const g = gate.body, per = (v: number) => `$${(v * 1000).toFixed(4)}`

  const accuracy = table(['Held-out questions', 'General model alone', 'Plumb', 'Likely range for Plumb'],
    [...LANGS.map((l) => [NAME[l], pct(alone.filter((r) => r.lang === l)), pct(plumb.filter((r) => r.lang === l)), span(plumb.filter((r) => r.lang === l))]), ['The four besides English', ...[alone, plumb].map((s) => pct(s.filter((r) => r.lang !== 'en'))), span(plumb.filter((r) => r.lang !== 'en'))], ['All five', pct(alone), pct(plumb), span(plumb)]])
  const alonePlumb = plumb.filter((r) => r.route === 'adapted'), same = alone.filter((_, i) => plumb[i]!.route === 'adapted')
  const count = (a: number, b: number) => `${((a / b) * 100).toFixed(1)}% (${a} of ${b})`
  const rates = [table([`On ${plumb.length} held-out askings`, 'Plumb'], [
    ['Answers from a checked statement', count(alonePlumb.length, plumb.length)],
    ['Right when it answers', pct(alonePlumb)],
    ['Withholds, and passes the question on', count(plumb.length - alonePlumb.length, plumb.length)],
  ]), '',
    `- On the ${same.length} askings Plumb answers alone, the general model was right ${pct(same)}, asked ${civic.batchSize} to a request${single ? `, and ${pct(single.items)} asked one at a time` : ''}.`,
    `- Of the ${outside.length} askings whose answer is nowhere in the corpus, it passed on ${outside.filter((r) => !r.sure).length} and answered ${outside.filter((r) => r.sure).length} wrongly.`,
  ].join('\n')
  const main = [accuracy, '',
    `- Gate: ${g.wins} questions won, ${g.losses} lost, net ${g.net} against ${g.threshold.minNetWins} needed. Verdict: ${g.verdict}.`,
    `- Cost per thousand questions at list price: ${per(g.candidate.costPerTaskUsd)} against ${per(g.incumbent.costPerTaskUsd)}. Tokens per question: ${g.candidate.tokensPerTask.toFixed(0)} against ${g.incumbent.tokensPerTask.toFixed(0)}.`,
    `- A small open model (${bare.model.id}) was right ${pct(bare.items)} closed book, and ${pct(fed.items)} when handed the statements Plumb chose.`,
  ].join('\n')
  // The threshold that serves beside the stricter one that was tried, on the same askings and recorded replies.
  const trial = JSON.parse(readFileSync('results/trials/threshold-corrections.json', 'utf8')) as Trial
  const tried = [latest('reader-civic') as unknown as ReaderFile, JSON.parse(readFileSync('results/trials/20261228T1907-reader-civic.json', 'utf8')) as ReaderFile]
  tried.forEach((t, i) => { if (t.threshold !== trial.arms[i]!.threshold || t.model.id !== trial.arms[i]!.artefactId) throw new Error('The trial files describe different versions') })
  const replies = new Map(civic.items.map((r) => [`${r.itemId}:${r.lang}`, r.correct]))
  const tradeoff = table(['', `${tried[0]!.threshold}, serving`, `${tried[1]!.threshold}, tried`], [
    [`Answered wrongly, of the ${outside.length} askings whose answer is nowhere in the corpus`, ...tried.map((t) => count(t.items.filter((r) => split.get(r.itemId) === 'withheld' && r.sure).length, outside.length))],
    ['Answers from a checked statement', ...tried.map((t) => count(t.items.filter((r) => r.sure).length, t.items.length))],
    ['Right when it answers', ...tried.map((t) => pct(t.items.filter((r) => r.sure)))],
    ['Right, every question counted', ...tried.map((t) => pct(t.items.map((r) => ({ correct: r.sure ? r.correct : replies.get(`${r.itemId}:${r.lang}`)! }))))],
    ['**Candidate corrections that passed the gate**', ...trial.arms.map((a) => `**${a.corrections.filter((c) => c.verdict === 'passed').length} of ${a.corrections.length}**`)],
  ])
  const steps = table(['Confidence step', 'Still answered with the statement taken out', 'Right with the statement present'],
    trial.steps.map((s) => [`${Number(s.threshold.toFixed(5))}${s.threshold === tried[0]!.threshold ? ', serving' : s.threshold === tried[1]!.threshold ? ', what the rule gives' : ''}`, `${s.absentAnswered} of ${s.absentAsked}`, `${s.presentRight} of ${s.presentAsked}`]))
  const effect = [table(['Kind of failure', 'Questions', 'Meaning'], [
    ['Knowledge', `${effects['knowledge-failure']} of ${total}`, 'Wrong in English and in every other language'],
    ['Language', `${effects['language-failure']} of ${total}`, 'Right in English, wrong in at least one other language'],
    ['Mixed', `${effects.mixed} of ${total}`, 'Wrong in English, right in another language'],
    ['Known', `${effects.known} of ${total}`, 'Right in all five languages'],
  ]), ...(control ? ['', `Control on school questions, AfriMMLU, multiple choice, chance is 25%: ${LANGS.filter((l) => control.items.some((r) => r.lang === l)).map((l) => `${NAME[l]} ${pct(control.items.filter((r) => r.lang === l))}`).join(', ')}. Asked in ${new Set(control.items.map((r) => r.lang)).size} of the ${LANGS.length - 1} languages this dataset shares with Plumb.`] : [])].join('\n')
  const premium = table(['Language', 'Tokeniser', 'Same content', 'Per word', 'Published, per word', 'Corpus', 'Passages'],
    tax.rows.map((r) => [NAME[r.lang], r.tokeniser, `${r.multiplier.toFixed(2)}×`, `${r.perWordMultiplier.toFixed(2)}×`, r.published ? `${r.published.toFixed(2)}×` : 'not reported', r.corpus, String(r.pairs)]))
  const runsTable = table(['Run', 'Model', 'Sample', 'Batch', 'Status', 'Finished', 'List price'],
    files.map(({ data: d }) => [d.runId, d.model.reported || d.model.id, String(d.sampleSize), String(d.batchSize), d.status, d.finishedAt.slice(0, 16).replace('T', ' ') + ' UTC', `$${d.listPriceUsd.toFixed(5)}`]))
  const spend = `List price across every recorded run: $${files.reduce((s, f) => s + f.data.listPriceUsd, 0).toFixed(4)}. Billed: $${files.reduce((s, f) => s + f.data.billedUsd, 0).toFixed(2)}.`
  // How often the closest statement is about the question, on held-out askings Plumb passes on.
  const passed = GROUND_TRUTH.filter((i) => i.split !== 'train').flatMap((i) => LANGS.map((l) => ({ id: i.id, near: runtime.closest(i.question[l], l, 0)! }))).filter((x) => x.near.confidence < run.body.artefact.threshold)
  const below = passed.filter((x) => x.near.confidence < LEAD_FLOOR), above = passed.filter((x) => x.near.confidence >= LEAD_FLOOR)
  const about = (rows: typeof passed) => `${rows.filter((x) => x.near.document.id === x.id).length} of ${rows.length}`
  const leads = `Plumb passes on ${passed.length} of the held-out askings. Below the floor of ${LEAD_FLOOR}, the closest statement is about the question in ${about(below)}. At or above it, ${about(above)}.`
  return { leads, tradeoff, steps, rates, main, effect, premium, runs: runsTable, spend }
}

const DOCS = ['README.md', 'SUBMISSION.md', 'DECISIONS.md', 'docs/method.md', 'docs/architecture.md']
/** Returns the documents whose tables no longer match the result files. */
export function refresh(write: boolean): string[] {
  const blocks = report(), stale: string[] = []
  for (const doc of DOCS.filter((d) => existsSync(d))) {
    const before = readFileSync(doc, 'utf8')
    const after = before.replace(/<!-- results:(\w+) -->[\s\S]*?<!-- \/results -->/g, (_, k: string) => `<!-- results:${k} -->\n${blocks[k]}\n<!-- /results -->`)
    if (after !== before) { stale.push(doc); if (write) writeFileSync(doc, after) }
  }
  return stale
}
if (process.argv[1]?.endsWith('report.ts')) {
  const stale = refresh(!process.argv.includes('--check'))
  console.log(stale.length ? `${process.argv.includes('--check') ? 'Out of date' : 'Updated'}: ${stale.join(', ')}` : 'Tables match the result files')
}
