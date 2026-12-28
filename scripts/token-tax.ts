/**
 * Token premium per language: tokens for the same content, divided by tokens for
 * the English original, summed over the corpus. Two tokenisers, two corpora.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { Tokenizer } from '@huggingface/tokenizers'
import { getEncoding } from 'js-tiktoken'

const passages = (code: string) => {
  const seen = new Map<string, string>()
  for (const line of readFileSync(`.data/belebele-${code}.jsonl`, 'utf8').trim().split('\n')) {
    const r = JSON.parse(line) as { link: string; question_number: number; flores_passage: string }
    seen.set(`${r.link}|${r.question_number}`, r.flores_passage)
  }
  return seen
}
const eng = passages('eng')
const parallel = (code: string) => {
  const other = passages(code)
  const seen = new Set<string>()
  const pairs: [string, string][] = []
  for (const [k, en] of eng) if (other.has(k) && !seen.has(en)) { seen.add(en); pairs.push([en, other.get(k)!]) }
  return pairs
}
const pidgin = readFileSync('.data/mafand-pcm.json', 'utf8').trim().split('\n')
  .map((l) => JSON.parse(l) as { translation: { en: string; pcm: string } }).map((r): [string, string] => [r.translation.en.trim(), r.translation.pcm.trim()])

const corpora = {
  yo: { corpus: 'Belebele passages', pairs: parallel('yor') }, ig: { corpus: 'Belebele passages', pairs: parallel('ibo') },
  ha: { corpus: 'Belebele passages', pairs: parallel('hau') }, pcm: { corpus: 'MAFAND-MT en-pcm test', pairs: pidgin },
}

mkdirSync('.data', { recursive: true })
const load = async (repo: string) => {
  const get = async (f: string) => { const r = await fetch(`https://huggingface.co/${repo}/resolve/main/${f}`); if (!r.ok) throw new Error(`${repo}/${f}: HTTP ${r.status}`); return r.json() }
  const t = new Tokenizer(await get('tokenizer.json') as object, await get('tokenizer_config.json') as object)
  return (text: string) => t.encode(text, { add_special_tokens: false }).ids.length
}
const o200k = getEncoding('o200k_base')
const tokenisers: { id: string; count: (t: string) => number }[] = [
  { id: 'o200k_base', count: (t) => o200k.encode(t).length },
  { id: 'gemma-3', count: await load('unsloth/gemma-3-1b-it') },
]
const published: Record<string, Record<string, number>> = { o200k_base: { yo: 1.85, ig: 1.42, ha: 1.35, pcm: 1.032 } }

const rows = tokenisers.flatMap(({ id, count }) => Object.entries(corpora).map(([lang, { corpus, pairs }]) => {
  const english = pairs.reduce((s, [a]) => s + count(a), 0)
  const target = pairs.reduce((s, [, b]) => s + count(b), 0)
  const words = (i: 0 | 1) => pairs.reduce((s, p) => s + p[i].split(/\s+/).length, 0)
  const perWord = (target / words(1)) / (english / words(0))
  return {
    tokeniser: id, lang, corpus, pairs: pairs.length, englishTokens: english, languageTokens: target,
    multiplier: target / english, perWordMultiplier: perWord, published: published[id]?.[lang] ?? null,
  }
}))
const out = {
  schema: 1, runId: `${new Date().toISOString().slice(0, 16).replace(/[-:]/g, '')}-token-tax`, measuredAt: new Date().toISOString(),
  publishedSource: 'arXiv 2606.24460. Published figures are tokens per word relative to English; the multiplier here is tokens per unit of the same content.', rows,
}
writeFileSync('results/token-tax.json', `${JSON.stringify(out, null, 1)}\n`)
const { logRun } = await import('./lib.ts')
logRun('results/token-tax.json', { runId: out.runId, status: 'complete', n: rows.reduce((s, r) => s + r.pairs, 0), listPriceUsd: 0, billedUsd: 0 })
console.table(rows.map((r) => ({ ...r, multiplier: r.multiplier.toFixed(3), perWordMultiplier: r.perWordMultiplier.toFixed(3) })))
