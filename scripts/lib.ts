import { createHash } from 'node:crypto'
import { appendFileSync, existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { gradeChoice, grade, sample, SpendGuard, type Provider, type ResultFile, type Task } from '@plumb/bench'
import { GROUND_TRUTH, LANGS, type Lang } from '@plumb/corpus'
import { keylessGeneral, openAiCompatible } from '@plumb/bench'

export const SEED = 7
export const digest = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex')

export function resultFiles(): { path: string; data: ResultFile }[] {
  if (!existsSync('results/runs')) return []
  return readdirSync('results/runs').filter((f) => f.endsWith('.json')).sort()
    .map((f) => ({ path: `results/runs/${f}`, data: JSON.parse(readFileSync(`results/runs/${f}`, 'utf8')) as ResultFile }))
}

/** The ceiling covers every run ever recorded, so a new run starts from their total. */
export const buildGuard = () => new SpendGuard(resultFiles().reduce((s, r) => s + r.data.listPriceUsd, 0))

export function saveResult(result: ResultFile): string {
  const path = `results/runs/${result.runId}.json`
  writeFileSync(path, `${JSON.stringify(result, null, 1)}\n`)
  return path
}

/** Every finished run leaves a line here with the hash of the file it produced. */
export function logRun(path: string, summary: Record<string, unknown>) {
  appendFileSync('results/run-log.jsonl', `${JSON.stringify({ at: new Date().toISOString(), file: path, sha256: digest(path), ...summary })}\n`)
}

export const HELD_OUT = GROUND_TRUTH.filter((i) => i.split !== 'train')

export function civicTasks(langs: readonly Lang[] = LANGS, n = HELD_OUT.length): Task[] {
  return langs.flatMap((lang) => sample(HELD_OUT, n, SEED).map((item): Task => ({
    itemId: item.id, lang, prompt: item.question[lang], grade: (a) => grade(a, item.key, lang),
  })))
}

/** Reads a printed list of strings. A quote only closes when a comma or the bracket follows it. */
export function parseOptions(printed: string): string[] {
  const body = printed.trim().replace(/^\[/, '').replace(/\]$/, '')
  const out: string[] = []
  let i = 0
  while (i < body.length) {
    const quote = body[i]
    if (quote !== "'" && quote !== '"') { i++; continue }
    let j = i + 1
    while (j < body.length && !(body[j] === quote && /^\s*(,|$)/.test(body.slice(j + 1)))) j++
    out.push(body.slice(i + 1, j).replace(/\\u200c|\u200c/g, '').replace(/\\'/g, "'"))
    i = j + 1
  }
  return out
}

const AFRI: Partial<Record<Lang, string>> = { en: 'eng', yo: 'yor', ig: 'ibo', ha: 'hau' }
export function afriMmluTasks(n: number): Task[] {
  const rows = Object.fromEntries(Object.entries(AFRI).map(([lang, code]) => [lang,
    readFileSync(`.data/afrimmlu-${code}.tsv`, 'utf8').trimEnd().split('\n').slice(1).map((l) => l.split('\t'))]))
  // Arithmetic is left out: this arm is a control for knowledge, not calculation.
  const usable = rows.en!.map((r, i) => ({ r, i })).filter(({ r }) => !/mathematics/.test(r[3] ?? '')).map(({ i }) => i)
    .filter((i) => Object.values(rows).every((list) => list[i]?.[2] === rows.en![i]![2] && parseOptions(list[i]?.[1] ?? '').length === 4))
  const chosen = sample(usable, n, SEED)
  return (Object.keys(AFRI) as Lang[]).flatMap((lang) => chosen.map((i): Task => {
    const [question, choices, answer] = rows[lang]![i]!
    const options = parseOptions(choices!)
    return {
      itemId: `afrimmlu-${i}`, lang,
      prompt: `${question} ${options.map((o, k) => `(${'ABCD'[k]}) ${o}`).join(' ')}`,
      grade: (a) => gradeChoice(a, answer!.trim()),
    }
  }))
}

/**
 * Provider choice. A key for any OpenAI-compatible service replaces the keyless
 * tier, which is how a larger model is measured without changing code.
 */
export function generalProvider(): Provider {
  const { PLUMB_GENERAL_URL: url, PLUMB_GENERAL_KEY: key, PLUMB_GENERAL_MODEL: model } = process.env
  if (url && model) {
    return openAiCompatible({
      id: 'configured', label: model, model, url, ...(key ? { key } : {}), billed: true, minIntervalMs: Number(process.env.PLUMB_GENERAL_INTERVAL_MS ?? 0),
      price: { inputPerM: Number(process.env.PLUMB_GENERAL_IN ?? 5), outputPerM: Number(process.env.PLUMB_GENERAL_OUT ?? 30), source: 'environment' },
    })
  }
  return keylessGeneral()
}
