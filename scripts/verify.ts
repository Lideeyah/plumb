/**
 * The definition of done. Twenty checks, run as `pnpm verify`, non-zero on any failure.
 *
 * Browser checks run against a production build. The outside service allows one
 * request a minute and a hundred a day, so in these checks its replies are
 * replayed from the recorded baseline run: real words from a real run, never
 * invented ones. The build under test is otherwise untouched.
 */
import { AxeBuilder } from '@axe-core/playwright'
import { openAdapter, PlatformError, selectAdapter, type Candidate } from '@plumb/adapt'
import { classify, countEffects, grade, SPEND_CEILING_USD, SpendGuard, runBench, summarise, type Provider } from '@plumb/bench'
import { assertNoHeldOut, CORPUS, GROUND_TRUTH, heldOutIntersection, LANGS, type Corpus, type Lang } from '@plumb/corpus'
import { evaluate, indexGeneral, toGateItems } from '@plumb/gate'
import { Runtime, type ServingBody } from '@plumb/serve'
import { MemoryBackend, Store, type StoredRecord } from '@plumb/store'
import { getEncoding } from 'js-tiktoken'
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright'
import postcss from 'postcss'
import { build, parseSync, preview } from 'vite'
import { digest, HELD_OUT, resultFiles, SEED } from './lib.ts'
import { refresh } from './report.ts'

const json = <T>(path: string) => JSON.parse(readFileSync(path, 'utf8')) as T
const run = (cmd: string, args: string[], opts: object = {}) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], ...opts })
function must(ok: unknown, why: string): asserts ok { if (!ok) throw new Error(why) }
const norm = (s: string) => s.normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim()

const results: { n: number; title: string; ok: boolean }[] = []
async function check(n: number, title: string, fn: () => Promise<string> | string) {
  const began = Date.now()
  try {
    const detail = await fn()
    results.push({ n, title, ok: true })
    console.log(`PASS ${String(n).padStart(2)}  ${title}\n         ${detail} (${((Date.now() - began) / 1000).toFixed(1)} s)`)
  } catch (e) {
    results.push({ n, title, ok: false })
    console.log(`FAIL ${String(n).padStart(2)}  ${title}\n         ${(e as Error).message.split('\n').slice(0, 14).join('\n         ')}`)
  }
}

// ---------------------------------------------------------------- shared material
const files = resultFiles()
const latest = (arm: string) => files.filter((f) => f.data.arm === arm).at(-1)
const civic = latest('general-civic')!
const history = json<{ records: StoredRecord[] }>('results/records.json').records
const log = readFileSync('results/run-log.jsonl', 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { file: string; sha256: string; runId: string; n: number })
const BASE = 'http://localhost:4199/'
const ROUTES = ['', 'instrument/', 'instrument/adapt/', 'instrument/serve/', 'instrument/corrections/']
const LIVE = json<{ homepage: string }>('package.json').homepage

const recorded = new Map(civic.data.items.map((r) => [norm(HELD_OUT.find((i) => i.id === r.itemId)!.question[r.lang]), r]))
const silent: Provider = { id: 'none', label: 'None', model: 'none', price: civic.data.price, billed: false, minIntervalMs: 0, async complete() { throw new Error('not expected to be called') } }
const makeRuntime = (extra: Partial<ConstructorParameters<typeof Runtime>[0]> = {}, records: StoredRecord[] = []) =>
  new Runtime({ store: new Store(new MemoryBackend(records)), corpus: CORPUS, items: GROUND_TRUTH, general: civic.data, provider: silent, seed: SEED, ...extra })

let browser: Browser
async function context(opts: Parameters<Browser['newContext']>[0] = {}, theme: 'light' | 'dark' = 'light'): Promise<BrowserContext> {
  const c = await browser.newContext({ viewport: { width: 1280, height: 800 }, colorScheme: theme, ...opts })
  if (theme === 'dark') await c.addInitScript(() => localStorage.setItem('plumb:theme', 'dark'))
  await c.route('**/text.pollinations.ai/**', async (route) => {
    const body = route.request().postDataJSON() as { messages: { content: string }[] }
    const asked = body.messages.at(-1)!.content
    const lines = asked.split('\n').map((l) => l.replace(/^\d+\.\s/, ''))
    const replies = lines.map((l) => recorded.get(norm(l)))
    if (replies.some((r) => !r)) return route.abort()
    const text = lines.length === 1 ? replies[0]!.answer : replies.map((r, i) => `${i + 1}. ${r!.answer}`).join('\n')
    await route.fulfill({ json: { model: civic.data.model.reported, choices: [{ message: { content: text } }], usage: { prompt_tokens: Math.round(replies.reduce((s, r) => s + r!.tokensIn, 0)), completion_tokens: Math.round(replies.reduce((s, r) => s + r!.tokensOut, 0)) } } })
  })
  return c
}
const watch = (page: Page, errors: string[]) => { page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()) }) }
/** Waits until every entry animation has really finished, however slow the machine. */
async function settle(page: Page) {
  await page.waitForTimeout(400)
  await page.evaluate(async () => {
    await document.fonts.ready
    await Promise.allSettled(document.getAnimations().filter((a) => a.effect?.getComputedTiming().iterations !== Infinity).map((a) => a.finished))
  })
  await page.waitForTimeout(300)
}

interface Seen { figures: { value: number; text: string; source: string; n: number; at: string; tagged: boolean; as: string }[]; loose: string[]; records: { id: string }[] }
/** Reads every figure in the page, and every digit that is not inside something that explains it. */
const scan = (page: Page): Promise<Seen> => page.evaluate(() => {
  const figures = [...document.querySelectorAll<HTMLElement>('[data-figure]')].map((e) => ({
    value: Number(e.dataset.value), text: e.textContent ?? '', source: e.dataset.source ?? '', n: Number(e.dataset.n), at: e.dataset.at ?? '', as: e.dataset.figure ?? '',
    tagged: !!e.closest('[data-figure-group]')?.querySelector('[data-provenance]'),
  }))
  const loose: string[] = []
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  for (let node = walk.nextNode(); node; node = walk.nextNode()) {
    const at = node.parentElement!
    if (/\d/.test(node.textContent ?? '') && !at.closest('[data-figure],[data-quoted],[data-ident],time,script,style')) loose.push(node.textContent!.trim().slice(0, 80))
  }
  const key = Object.keys(localStorage).find((k) => k.startsWith('plumb:records:'))
  return { figures, loose, records: key ? JSON.parse(localStorage.getItem(key)!) as { id: string }[] : [] }
})
const seen: { where: string; scan: Seen }[] = []
const look = async (page: Page, where: string) => { await settle(page); seen.push({ where, scan: await scan(page) }) }

// ---------------------------------------------------------------- the walks
const loop = GROUND_TRUTH.find((i) => i.id === 'legal-aid-line')!
const CHECK_QUESTION = 'Which phone number do I call for the Legal Aid Council?'
const walk = { trigger: '', first: '', second: '', gate: '', errors: [] as string[], words: [] as string[], asked: [] as string[], measured: false, failedGate: '', rolledBack: false, split: '', rates: '', examples: 0, headline: '', done: false }

/** The interface strings of the question page, with quoted material kept apart. */
const strings = (page: Page) => page.evaluate(() => {
  const ui: string[] = [], quoted: string[] = []
  const walkText = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
  for (let node = walkText.nextNode(); node; node = walkText.nextNode()) {
    if (node.parentElement!.closest('script,style')) continue
    ;(node.parentElement!.closest('[data-quoted]') ? quoted : ui).push(node.textContent ?? '')
  }
  for (const e of document.querySelectorAll('*')) for (const a of ['aria-label', 'title', 'placeholder', 'alt']) { const v = e.getAttribute(a); if (v) ui.push(v) }
  ui.push(document.title, document.querySelector('meta[name=description]')?.getAttribute('content') ?? '')
  return { ui, quoted }
})

async function drive() {
  const c = await context({ reducedMotion: 'no-preference' })
  const page = await c.newPage(); watch(page, walk.errors)
  const listen = async () => { const s = await strings(page); walk.words.push(...s.ui); walk.asked.push(...s.quoted) }

  // The question page, on a phone, with nothing stored.
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(BASE); await listen()
  for (const l of LANGS) {
    await page.selectOption('select', l)
    // Every suggested question must get a checked answer, in every language.
    for (let i = 0; i < await page.locator('.example').count(); i++) {
      const text = await page.locator('.example').nth(i).innerText()
      await page.locator('.example').nth(i).click()
      await page.locator('article.answer [data-provenance]').waitFor(); await listen()
      const kind = await page.locator('article.answer [data-provenance]').first().getAttribute('data-provenance')
      must(kind === 'measured', `The suggested question "${text}" came back ${kind}`)
      walk.examples++
      await page.reload(); await page.locator('.example').first().waitFor()
    }
  }
  await page.selectOption('select', 'en')
  await page.fill('textarea', loop.question.en); await page.getByRole('button', { name: 'Ask', exact: true }).click()
  await page.locator('article.answer .lede').waitFor()
  walk.first = (await page.locator('article.answer .lede').innerText()).trim()
  must(!await page.locator('aside.answer').count(), 'A statement about something else was offered beside an unchecked answer')
  await look(page, 'question page, answered'); await listen()
  await page.getByRole('button', { name: 'This is wrong' }).click(); await listen()
  await page.getByLabel('What is the correct answer?').fill(loop.answer)
  await page.getByLabel('Where can we check it?').fill(loop.source.url)
  await page.getByRole('button', { name: 'Send correction' }).click()
  await page.getByText('waiting to be checked').waitFor(); await listen()
  await page.getByRole('link', { name: 'See it in the queue' }).click()

  // The instrument. The correction that just arrived is reviewed.
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.getByText('Waiting for review', { exact: true }).waitFor()
  await look(page, 'corrections, waiting')
  await page.getByRole('button', { name: 'Review' }).click()
  await page.getByLabel('What a right answer must contain').fill('7031915990')
  await page.getByLabel('Whose page it is').fill(loop.source.name)
  await page.getByRole('button', { name: 'Admit correction' }).click()
  await page.getByRole('alert').waitFor() // refused until the question is asked another way
  await page.getByLabel('The same question in different words').fill(CHECK_QUESTION)
  await page.getByRole('button', { name: 'Admit correction' }).click()
  // Nothing else is pressed. The admission starts the run, and the gate decides.
  await page.getByText('In use', { exact: true }).waitFor({ timeout: 60_000 })
  await look(page, 'corrections, admitted')

  await page.getByRole('link', { name: 'Adapt', exact: true }).click()
  await page.locator('.gate').nth(1).waitFor({ timeout: 60_000 })
  walk.gate = (await page.locator('.gate').first().locator('.verdict').innerText()).trim()
  walk.trigger = await page.locator('.timeline tbody tr').first().locator('td').nth(3).innerText()
  await look(page, 'adapt, after a run')
  await page.goto(BASE); await page.fill('textarea', loop.question.en); await page.getByRole('button', { name: 'Ask', exact: true }).click()
  await page.locator('article.answer .lede').waitFor()
  walk.second = (await page.locator('article.answer .lede').innerText()).trim()

  // Measure a baseline, be refused, roll back, promote again, watch the split.
  await page.goto(`${BASE}instrument/`); await page.evaluate(() => localStorage.removeItem('plumb:last-outside'))
  await page.getByRole('button', { name: 'Measure baseline' }).click()
  await page.locator('.replies li').first().waitFor({ timeout: 60_000 })
  walk.measured = await page.locator('.replies li').count() === civic.data.batchSize
  await look(page, 'baseline, measured live')
  walk.rates = await page.locator('.pairs').first().innerText(); walk.headline = await page.locator('.pairs').nth(1).innerText()
  await page.getByRole('link', { name: 'Adapt', exact: true }).click()
  const count = await page.locator('.gate').count()
  await page.getByRole('button', { name: 'Run adaptation' }).click()
  await page.locator('.gate').nth(count).waitFor({ timeout: 60_000 })
  walk.failedGate = await page.locator('.gate').first().innerText()
  await page.getByRole('button', { name: 'Roll back' }).click()
  await page.getByText('Rolled back to').first().waitFor()
  walk.rolledBack = await page.locator('tr.undone').count() > 0
  await look(page, 'adapt, rolled back')
  await page.getByRole('button', { name: 'Run adaptation' }).click()
  await page.locator('.gate').nth(count + 1).waitFor({ timeout: 60_000 })
  await page.getByRole('link', { name: 'Serve', exact: true }).click()
  await look(page, 'serve, with traffic')
  walk.split = await page.locator('.meters > div').first().locator('.legend').innerText()
  await page.getByRole('link', { name: 'Corrections', exact: true }).click()
  await page.getByText('In use', { exact: true }).first().waitFor()
  await look(page, 'corrections, in use')
  walk.done = true
  await c.close()
}

// ---------------------------------------------------------------- start
console.log(`Plumb verification, ${new Date().toISOString()}, commit ${run('git', ['rev-parse', '--short', 'HEAD']).trim()}\n`)
await build({ root: 'app', configFile: 'app/vite.config.ts', logLevel: 'error' })
const server = await preview({ root: 'app', configFile: 'app/vite.config.ts', logLevel: 'error', preview: { port: 4199, strictPort: true } })
browser = await chromium.launch()
let walkError: Error | null = null
try { await drive() } catch (e) { walkError = e as Error }
const fresh = await context(); const freshPage = await fresh.newPage()
for (const r of ROUTES) { await freshPage.goto(BASE + r); await look(freshPage, r || 'question page') }
await fresh.close()

console.log('Measurement integrity')
await check(1, 'Every rendered figure traces to a stored result with a sample size and time', async () => {
  const bad: string[] = []
  // Static: no digit may be typed into interface text.
  const sources = readdirSync('app/src', { recursive: true, encoding: 'utf8' }).filter((f) => f.endsWith('.tsx'))
  const visible = new Set(['aria-label', 'title', 'placeholder', 'alt', 'about', 'than', 'label'])
  for (const f of sources) {
    const visit = (node: unknown, inText: boolean): void => {
      if (Array.isArray(node)) { for (const x of node) visit(x, inText); return }
      if (!node || typeof node !== 'object') return
      const o = node as Record<string, unknown> & { type?: string }
      if (o.type === 'JSXText' && /\d/.test(String(o.value))) bad.push(`${f}: "${String(o.value).trim()}"`)
      if (inText && o.type === 'Literal' && /\d/.test(String(o.value))) bad.push(`${f}: ${String(o.raw)}`)
      if (inText && o.type === 'TemplateElement' && /\d/.test(JSON.stringify(o.value))) bad.push(`${f}: template ${JSON.stringify(o.value)}`)
      if (o.type === 'JSXElement') { visit(o.openingElement, false); for (const ch of o.children as { type: string; expression?: unknown }[]) visit(ch, ch.type === 'JSXExpressionContainer' && ['Literal', 'TemplateLiteral', 'ConditionalExpression', 'LogicalExpression'].includes((ch.expression as { type: string }).type) && !JSON.stringify(ch.expression).includes('"JSXElement"')); return }
      if (o.type === 'JSXAttribute') { visit(o.value, visible.has(String((o.name as { name: string }).name))); return }
      for (const [k, v] of Object.entries(o)) if (k !== 'type' && k !== 'test' && k !== 'property') visit(v, inText)
    }
    visit(parseSync(f, readFileSync(join('app/src', f), 'utf8')).program.body, false)
  }
  // Rendered: every figure names a file or record that exists, and its value can be recomputed for the headlines.
  const ids = new Set(history.map((r) => r.id)); const logged = new Set(log.map((l) => l.file))
  let figures = 0
  for (const { where, scan: s } of seen) {
    const local = new Set(s.records.map((r) => r.id))
    for (const f of s.figures) {
      figures++
      if (!Number.isFinite(f.value) || !Number.isInteger(f.n) || f.n < 0 || Number.isNaN(Date.parse(f.at))) bad.push(`${where}: "${f.text}" has no sample size or time`)
      if (!(existsSync(f.source) && logged.has(f.source)) && !ids.has(f.source) && !local.has(f.source)) bad.push(`${where}: "${f.text}" names ${f.source}, which is not stored`)
    }
    for (const l of s.loose) bad.push(`${where}: a number with no source, "${l}"`)
  }
  const page = seen.find((s) => s.where === 'instrument/')!.scan.figures.filter((f) => f.as === 'percent').map((f) => f.text)
  for (const l of LANGS) { const a = summarise(civic.data.items.filter((r) => r.lang === l)).accuracy; must(page.includes(`${(a * 100).toFixed(1)}%`), `Recomputed ${l} accuracy ${(a * 100).toFixed(1)}% is not on the Baseline page`) }
  must(figures > 100, `Only ${figures} figures were seen`)
  must(!bad.length, [...new Set(bad)].slice(0, 12).join('\n'))
  return `${figures} rendered figures across ${seen.length} page states, ${sources.length} components scanned`
})
await check(2, 'No result file holds a figure without a run in the run log', () => {
  const tracked = [...files.map((f) => f.path), ...readdirSync('results/trials').map((f) => `results/trials/${f}`), 'results/token-tax.json', 'results/records.json']
  for (const p of tracked) must(log.findLast((l) => l.file === p)?.sha256 === digest(p), `${p} does not match its line in the run log`)
  for (const { path, data } of files) {
    must(data.items.length === data.sampleSize, `${path}: sample size does not match its items`)
    if (data.arm.endsWith('-civic') || data.arm === 'small-context' || data.arm === 'general-single') for (const r of data.items) {
      const right = grade(r.answer, HELD_OUT.find((i) => i.id === r.itemId)!.key, r.lang)
      must(data.arm === 'reader-civic' ? !r.correct || right : right === r.correct, `${path}: ${r.itemId} ${r.lang} does not regrade to its stored result`)
    }
  }
  const stale = refresh(false)
  must(!stale.length, `Tables out of date in ${stale.join(', ')}. Run pnpm report`)
  return `${tracked.length} files match the hashes in the run log, every civic answer regrades to its stored result, and the document tables match`
})
await check(3, 'The held-out split never reaches the adaptation layer', async () => {
  const given: Corpus[] = []
  const spy = { name: 'open' as const, propose: (corpus: Corpus, evalSet: typeof GROUND_TRUTH, opts?: object): Promise<Candidate> => { given.push(corpus); return openAdapter.propose(corpus, evalSet, opts) } }
  await makeRuntime({ adapter: spy }).adapt()
  const held = new Set(HELD_OUT.flatMap((i) => LANGS.map((l) => norm(i.question[l]))))
  const withheld = new Set(HELD_OUT.filter((i) => i.split === 'withheld').map((i) => i.id))
  for (const c of given) {
    must(c.questions.filter((q) => held.has(norm(q.text))).length === 0, 'A held-out question is in the corpus')
    must(c.documents.filter((d) => withheld.has(d.id)).length === 0, 'A withheld statement is in the corpus')
    must(heldOutIntersection(c, HELD_OUT).length === 0, 'The intersection is not empty')
  }
  const leak = { ...CORPUS, questions: [...CORPUS.questions, { id: 'leak', docId: CORPUS.documents[0]!.id, lang: 'en' as Lang, text: HELD_OUT[0]!.question.en }] }
  let refused = false
  try { assertNoHeldOut(leak, HELD_OUT) } catch { refused = true }
  must(refused, 'A planted leak was not refused')
  return `${held.size} held-out questions, ${given[0]!.questions.length} training questions, intersection empty, planted leak refused`
})
await check(4, 'Spend is under the ceiling, and the hard stop works', async () => {
  const list = files.reduce((s, f) => s + f.data.listPriceUsd, 0), billed = files.reduce((s, f) => s + f.data.billedUsd, 0)
  must(list <= SPEND_CEILING_USD, `List spend $${list} is over the ceiling`)
  let calls = 0
  const price = { inputPerM: 1000, outputPerM: 1000, source: 'simulated' }
  const dear: Provider = { ...silent, price, async complete() { calls++; return { text: 'x', model: 'x', tokensIn: 500, tokensOut: 500, latencyMs: 1 } } }
  const guard = new SpendGuard()
  const r = await runBench({ provider: dear, guard, batchSize: 1, system: '', tasks: Array.from({ length: 50 }, (_, i) => ({ itemId: `${i}`, lang: 'en' as Lang, prompt: 'x', grade: () => false })), meta: { runId: 'x', arm: 'x', title: 'x', seed: 1, dataset: { id: 'x', version: 'x', split: 'x' } } })
  must(r.status === 'stopped' && r.stopReason?.startsWith('SPEND_CEILING'), 'The simulated run was not stopped')
  must(guard.spent <= SPEND_CEILING_USD && r.items.length === calls && calls < 50, 'The stop came too late or lost results')
  return `$${billed.toFixed(2)} billed, $${list.toFixed(4)} at list price, ceiling $${SPEND_CEILING_USD}. Simulated run stopped after ${calls} of 50 calls at $${guard.spent.toFixed(2)} and kept them`
})

console.log('\nThe two effects')
await check(5, 'One item is a knowledge failure and another a language failure', () => {
  const effects = classify(civic.data.items), counts = countEffects(effects)
  const k = effects.find((e) => e.effect === 'knowledge-failure'), l = effects.find((e) => e.effect === 'language-failure')
  must(k && k.wrongIn.length === LANGS.length, 'No knowledge failure found'); must(l && !l.wrongIn.includes('en') && l.wrongIn.length > 0, 'No language failure found')
  return `${k.itemId} is wrong in all ${LANGS.length} languages; ${l.itemId} is right in English and wrong in ${l.wrongIn.join(', ')}. Of ${effects.length}: ${JSON.stringify(counts)}`
})
await check(6, 'Token premium is measured with a real tokeniser on real text', () => {
  const t = json<{ rows: { tokeniser: string; lang: string; corpus: string; pairs: number; multiplier: number; englishTokens: number; languageTokens: number }[] }>('results/token-tax.json')
  for (const l of ['pcm', 'yo', 'ig', 'ha']) must(t.rows.some((r) => r.lang === l && r.corpus && r.pairs >= 100), `No measurement for ${l}`)
  for (const r of t.rows) must(Math.abs(r.multiplier - r.languageTokens / r.englishTokens) < 1e-9, `${r.lang} multiplier does not follow from its token counts`)
  if (!existsSync('.data/mafand-pcm.json')) run('node', ['scripts/fetch-data.ts'])
  const enc = getEncoding('o200k_base')
  const pairs = readFileSync('.data/mafand-pcm.json', 'utf8').trim().split('\n').map((l) => JSON.parse(l) as { translation: { en: string; pcm: string } })
  const again = pairs.reduce((s, p) => s + enc.encode(p.translation.pcm.trim()).length, 0) / pairs.reduce((s, p) => s + enc.encode(p.translation.en.trim()).length, 0)
  const stored = t.rows.find((r) => r.lang === 'pcm' && r.tokeniser === 'o200k_base')!
  must(Math.abs(again - stored.multiplier) < 1e-9, `Pidgin remeasures to ${again}, not ${stored.multiplier}`)
  return t.rows.filter((r) => r.tokeniser === 'o200k_base').map((r) => `${r.lang} ${r.multiplier.toFixed(2)}x (${r.corpus}, ${r.pairs})`).join(', ') + '. Pidgin remeasured now and agrees'
})

console.log('\nAdaptation and gating')
await check(7, 'The open adapter finishes with no credentials and no network', () => {
  const code = `globalThis.fetch=()=>{throw new Error('network used')};const {selectAdapter}=await import('@plumb/adapt');const {CORPUS,GROUND_TRUTH}=await import('@plumb/corpus');const a=selectAdapter(process.env);const c=await a.propose(CORPUS,GROUND_TRUTH.filter(i=>i.split!=='train'));console.log(JSON.stringify([a.name,c.artefact.id,Object.keys(process.env)]))`
  const [name, id, env] = JSON.parse(run(process.execPath, ['--input-type=module', '-e', code], { env: { PATH: process.env.PATH } })) as [string, string, string[]]
  must(name === 'open', `The ${name} adapter was chosen`)
  must(!env.some((k) => /key|token|secret/i.test(k)), 'A credential was present')
  return `Built ${id} in a process with fetch disabled`
})
const gated = makeRuntime()
await check(8, 'A candidate that does not win is refused, with its margin', async () => {
  await gated.adapt()
  const good = gated.servingId()
  const worse = structuredClone(gated.contender(good).artefact!)
  worse.id = 'reader-weakened'; worse.threshold = 0; worse.weights = { word: 0, gram: 0, coverage: 0, kind: 1, example: 0, name: 0 }
  const refused = await gated.gate('simulated', { id: worse.id, artefact: worse })
  must(refused.body.verdict === 'failed' && refused.body.marginNet < 0, 'A weakened candidate was let through')
  must(gated.servingId() === good, 'A refused candidate is serving')
  const same = await gated.adapt()
  must(same.gate.body.verdict === 'failed', 'An unchanged candidate was promoted')
  return `Weakened candidate refused, ${refused.body.net} net against ${refused.body.threshold.minNetWins} needed (${refused.body.marginPoints.toFixed(1)} points). An identical one refused at ${same.gate.body.net} net`
})
await check(9, 'A promotion can be rolled back, and the cause is recorded', async () => {
  const from = gated.servingId()
  const r = await gated.rollBack('Verification run')
  must(gated.servingId() === 'general' && r.body.cause === 'Verification run' && r.body.from === from, 'The rollback was not recorded')
  must((await gated.store.verifyChain()).ok, 'The record chain is broken')
  return `${from} rolled back, cause "${(gated.store.list<ServingBody>('serving').at(-1)!).body.cause}", record chain intact`
})
await check(10, 'The platform adapter is chosen with credentials, falls back, and the interface says so', async () => {
  must(selectAdapter({ ADAPTION_API_KEY: 'example' }).name === 'platform' && selectAdapter({}).name === 'open', 'The wrong adapter was chosen')
  const adapter = selectAdapter({ ADAPTION_API_KEY: 'example' }, { fetchImpl: async () => new Response('', { status: 503 }), pollMs: 1 })
  const r = makeRuntime({ adapter }, history)
  const { run: made } = await r.adapt()
  must(made.body.adapter === 'open' && made.body.fallback?.from === 'platform', 'The fallback was not recorded')
  const c = await context(); const page = await c.newPage()
  await page.goto(`${BASE}instrument/adapt/`)
  await page.evaluate(([key, value]) => localStorage.setItem(key!, value!), [`plumb:records:${history.at(-1)!.hash.slice(0, 12)}`, JSON.stringify(r.store.all().slice(history.length))])
  await page.reload()
  const cell = await page.locator('.timeline tbody tr').first().locator('[data-adapter]').innerText()
  const before = await page.locator('.timeline tbody tr').last().locator('[data-adapter]').innerText()
  await c.close()
  must(/^Open, after the platform did not finish/.test(cell) && cell.includes('503'), `The interface says "${cell}"`)
  must(new PlatformError('x').code === 'PLATFORM_FAILED', 'Platform errors carry no code')
  return `Timeline reads "${cell}" for the run that fell back, and "${before}" for the shipped run`
})

console.log('\nThe loop')
await check(11, 'Wrong answer, correction, review, adaptation, gate, changed answer', () => {
  if (walkError && !walk.second) throw walkError
  must(!grade(walk.first, loop.key, 'en'), `The first answer was already right: ${walk.first}`)
  must(walk.trigger === 'Admitted correction', `The run was started by: ${walk.trigger}`)
  must(walk.gate === 'PASSED', `The gate said ${walk.gate}`)
  must(walk.second !== walk.first && grade(walk.second, loop.key, 'en'), `The second answer is "${walk.second}"`)
  return `"${loop.question.en}" The admission started the run.\n         before: ${walk.first}\n         after:  ${walk.second}`
})

console.log('\nCompleteness')
await check(12, 'No unfinished work anywhere in the repository', () => {
  const tracked = run('git', ['ls-files', '-co', '--exclude-standard']).trim().split('\n').filter((f) => !/\.(woff2|png)$|pnpm-lock/.test(f) && existsSync(f))
  const words = [['lorem', 'ipsum'].join(' '), 'TO' + 'DO', 'FIX' + 'ME', ['not', 'implemented'].join(' '), ['placeholder', 'figure'].join(' ')]
  const hits = tracked.flatMap((f) => { const t = readFileSync(f, 'utf8'); return words.filter((w) => (w === w.toUpperCase() ? new RegExp(`\\b${w}\\b`).test(t) : t.toLowerCase().includes(w))).map((w) => `${f}: ${w}`) })
  must(!hits.length, hits.join('\n'))
  const authors = new Set(run('git', ['log', '--format=%an <%ae>|%cn <%ce>']).trim().split('\n'))
  must(authors.size === 1 && [...authors][0] === Array(2).fill('Lydia Solomon <lydiasolomon137@gmail.com>').join('|'), `Commit identities: ${[...authors].join('; ')}`)
  must(!/^\s*co-authored-by/im.test(run('git', ['log', '--format=%B'])), 'A commit carries a trailer')
  run('npx', ['tsc', '--noEmit'])
  const tests = run('node', ['--test', '--test-reporter=tap', 'packages/**/*.test.ts'], { env: { ...process.env, NODE_TEST_CONTEXT: undefined } })
  return `${tracked.length} files clean, one commit identity, types check, ${tests.match(/^# pass (\d+)/m)?.[1]} unit tests pass`
})
await check(13, 'A clean clone builds and starts with the documented command', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'plumb-'))
  try {
    run('git', ['clone', '-q', process.cwd(), dir])
    const command = 'pnpm install && pnpm start'
    must(readFileSync(join(dir, 'README.md'), 'utf8').includes(command), 'The README does not give the command')
    const child = spawn('sh', ['-c', command], { cwd: dir, detached: true, stdio: 'ignore', env: { PATH: process.env.PATH, HOME: process.env.HOME, CI: 'true' } })
    try {
      let status = 0
      for (let i = 0; i < 240 && status !== 200; i++) { await new Promise((r) => setTimeout(r, 1000)); status = await fetch('http://localhost:4173/').then((r) => r.status, () => 0) }
      must(status === 200, 'It did not start within four minutes')
      const c = await context(); const page = await c.newPage()
      await page.goto('http://localhost:4173/'); await page.getByRole('heading', { level: 1 }).waitFor()
      await page.goto('http://localhost:4173/instrument/'); await page.locator('[data-figure]').first().waitFor()
      await c.close()
    } finally { process.kill(-child.pid!, 'SIGTERM') }
    const dirty = run('git', ['status', '--porcelain']).trim()
    return `\`${command}\` serves both surfaces from a fresh clone of ${run('git', ['rev-parse', '--short', 'HEAD']).trim()}${dirty ? ' (this tree has uncommitted changes that the clone does not)' : ''}`
  } finally { rmSync(dir, { recursive: true, force: true }) }
})
await check(14, 'Both public addresses answer and render', async () => {
  const c = await browser.newContext(); const page = await c.newPage(); const out: string[] = []
  for (const [url, what] of [[LIVE, 'Ask how to get it done'], [`${LIVE}instrument/`, 'Baseline']] as const) {
    const res = await page.goto(url, { waitUntil: 'load' })
    must(res?.status() === 200, `${url} answered ${res?.status()}`)
    await page.getByRole('heading', { level: 1, name: what }).waitFor({ timeout: 20_000 })
    out.push(`${url} 200`)
  }
  must(await page.locator('[data-figure]').count() > 0, 'The live instrument shows no figures')
  await c.close(); return out.join(', ')
})

console.log('\nInterface')
await check(15, 'Both surfaces finish their walks on an empty store', () => {
  if (walkError) throw walkError
  must(walk.done, 'The walk did not finish')
  must(walk.measured, 'The baseline measurement did not finish')
  must(/FAILED/.test(walk.failedGate) && /Failed by/.test(walk.failedGate), 'A refusal was not shown with its margin')
  must(walk.rolledBack, 'The rolled-back run did not stay in the timeline')
  must(/Answered alone.*Escalated/s.test(walk.split), 'The live split was not shown')
  must(!walk.errors.length, `Browser errors: ${walk.errors.join('; ')}`)
  // The headline figures are the published ones, even after this browser has adapted.
  const shipped = makeRuntime({}, history)
  const other = evaluate(shipped.contender(shipped.servingId()), toGateItems(GROUND_TRUTH), indexGeneral(civic.data)).filter((r) => r.lang !== 'en'), headline = `${(summarise(other).accuracy * 100).toFixed(1)}%`
  must(walk.headline.includes(headline) && readFileSync('README.md', 'utf8').includes(`| ${headline} (${summarise(other).correct} of ${other.length}) |`), `The Baseline page and the README do not both show ${headline}`)
  const rows = evaluate(shipped.contender(shipped.servingId()), toGateItems(GROUND_TRUTH), indexGeneral(civic.data)), own = rows.filter((r) => r.route === 'adapted')
  for (const v of [own.length / rows.length, summarise(own).accuracy, 1 - own.length / rows.length]) must(walk.rates.includes(`${(v * 100).toFixed(1)}%`), `The Baseline page does not lead with ${(v * 100).toFixed(1)}%`)
  return `${walk.examples} suggested questions got checked answers. Baseline still shows the published ${headline} after adapting. Asked in ${LANGS.length} languages, corrected, reviewed, adapted, refused, rolled back, promoted. Live split: ${walk.split.replace(/\s+/g, ' ')}. Outside replies replayed from ${civic.data.runId}`
})
await check(16, 'The question page never uses the instrument’s vocabulary', () => {
  const banned = ['model', 'inference', 'token', 'escalation', 'checkpoint', 'baseline', 'eval', 'fine-tune']
  // One exception: the warning on an unchecked answer says it came from a general model.
  const ui = [...new Set(walk.words.map((w) => w.trim()).filter(Boolean))].map((w) => (w.startsWith('We have not checked this answer.') ? w.replace(/general models?/g, '') : w))
  must(ui.length > 20, 'Too few strings were collected')
  must(!ui.some((s) => /pollinations/i.test(s)), 'The question page names the provider')
  const hits = ui.flatMap((s) => banned.filter((b) => s.toLowerCase().includes(b)).map((b) => `"${s}" has ${b}`))
  // Quoted answers and statements are other people's words, so only whole words count there.
  hits.push(...[...new Set(walk.asked)].flatMap((s) => banned.filter((b) => new RegExp(`\\b${b}s?\\b`, 'i').test(s)).map((b) => `quoted: "${s}" has ${b}`)))
  must(!hits.length, hits.join('\n'))
  return `${ui.length} interface strings and ${new Set(walk.asked).size} quoted passages checked`
})
await check(17, 'Every rendered figure has a provenance tag beside it', () => {
  const all = seen.flatMap((s) => s.scan.figures.map((f) => ({ ...f, where: s.where })))
  const bare = all.filter((f) => !f.tagged)
  must(all.length > 100 && !bare.length, bare.slice(0, 8).map((f) => `${f.where}: ${f.text}`).join('\n') || 'Too few figures')
  return `${all.length} figures, all tagged`
})
await check(18, 'No serious or critical accessibility problems on any route', async () => {
  const bad: string[] = []; let runs = 0
  for (const theme of ['light', 'dark'] as const) {
    const c = await context({ reducedMotion: 'reduce' }, theme); const page = await c.newPage()
    const audit = async (where: string) => {
      await settle(page); runs++
      const r = await new AxeBuilder({ page }).analyze()
      for (const v of r.violations.filter((x) => x.impact === 'serious' || x.impact === 'critical')) bad.push(`${theme} ${where}: ${v.id} on ${v.nodes.slice(0, 2).map((n) => n.target.join(' ')).join(', ')}`)
    }
    for (const r of ROUTES) { await page.goto(BASE + r); await audit(r || 'question page') }
    await page.goto(BASE); await page.fill('textarea', loop.question.en); await page.getByRole('button', { name: 'Ask', exact: true }).click()
    await page.locator('article.answer .lede').waitFor(); await page.getByRole('button', { name: 'This is wrong' }).click(); await audit('question page, composing')
    await page.getByLabel('What is the correct answer?').fill(loop.answer); await page.getByRole('button', { name: 'Send correction' }).click()
    await page.getByRole('link', { name: 'See it in the queue' }).click(); await page.getByRole('button', { name: 'Review' }).click(); await audit('corrections, reviewing')
    await page.goto(`${BASE}instrument/adapt/`); await page.getByRole('button', { name: 'Run adaptation' }).click(); await page.locator('.gate').nth(1).waitFor(); await audit('adapt, refused')
    await c.close()
  }
  must(!bad.length, bad.join('\n'))
  return `${runs} audits, light and dark, none serious or critical`
})
await check(19, 'Screenshots of every route, light and dark', async () => {
  mkdirSync('docs/screenshots', { recursive: true }); const made: string[] = []
  for (const theme of ['light', 'dark'] as const) {
    const c = await context({ reducedMotion: 'reduce' }, theme); const page = await c.newPage()
    const shot = async (name: string) => { await settle(page); const path = `docs/screenshots/${name}-${theme}.png`; await page.screenshot({ path }); made.push(path) }
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto(BASE); await shot('ask')
    await page.selectOption('select', 'yo'); await page.locator('.example').first().click(); await page.locator('article.answer').waitFor(); await shot('ask-answer')
    await page.setViewportSize({ width: 1280, height: 800 })
    for (const r of ROUTES.slice(1)) { await page.goto(BASE + r); await shot(r.split('/')[1] || 'baseline') }
    await c.close()
  }
  must(made.every((p) => existsSync(p)), 'A screenshot is missing')
  return `${made.length} images in docs/screenshots`
})

console.log('\nDesign conformance')
await check(20, 'Every colour, size, radius, space and easing in the built CSS is a token', () => {
  const light: Record<string, string> = {
    ground: '#F5F4F8', surface: '#FFFFFF', 'surface-sunken': '#ECEAF2', line: '#DDDAE6', 'line-strong': '#C4BFD2', ink: '#1A1726', 'ink-muted': '#5E5872', 'ink-faint': '#8E88A3',
    action: '#4A3C8F', 'action-hover': '#3E3179', 'action-press': '#332863', 'state-pass': '#2E6A4F', 'state-pass-bg': '#E8F0EC', 'state-watch': '#8A6A24', 'state-watch-bg': '#F6F1E4',
    'state-fail': '#96463C', 'state-fail-bg': '#F4EAE8', 'state-idle': '#5E5872', 'state-idle-bg': '#ECEAF2', 'series-baseline': '#9A93AD', 'series-adapted': '#3F7E8C', 'series-escalation': '#A8782E', 'series-grid': '#E4E1EC',
    s1: '4px', s2: '8px', s3: '12px', s4: '16px', s5: '24px', s6: '32px', s7: '48px', s8: '64px', 'r-sm': '4px', 'r-md': '8px', 'r-lg': '14px', ease: 'cubic-bezier(.2,0,0,1)', fast: '.12s', base: '.2s', slow: '.32s',
  }
  const sizes = { display: '34px/38px', title: '21px/27px', lede: '17px/26px', body: '15px/23px', label: '13px/18px', micro: '11px/14px', data: '13px/20px', figure: '28px/32px' }
  const flat = (v: string) => v.toLowerCase().replace(/\s+/g, '').replace(/0\.(\d)/g, '.$1').replace(/#(.)\1(.)\2(.)\3$/, '#$1$2$3').replace(/^(\d+)ms$/, (_, n) => `${String(Number(n) / 1000).replace(/^0/, '')}s`)
  const dir = 'app/dist/assets'; const bad: string[] = []; let decls = 0
  const defined: Record<string, string> = {}
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.css'))) {
    postcss.parse(readFileSync(join(dir, f), 'utf8')).walkDecls((d) => {
      const rule = d.parent as postcss.Rule | postcss.AtRule
      if (rule.type === 'atrule') return // font faces
      const selector = (rule as postcss.Rule).selector
      if (d.prop.startsWith('--')) { must(selector.startsWith(':root'), `${selector} defines ${d.prop}`); if (selector === ':root') defined[d.prop.slice(2)] = d.value; return }
      decls++
      const v = d.value.replace(/var\([^()]*(\([^()]*\))?[^()]*\)/g, 'TOKEN')
      const say = (why: string) => bad.push(`${selector} { ${d.prop}: ${d.value} } ${why}`)
      if (/#[0-9a-f]{3,8}\b|\b(rgb|hsl|oklch|lab|color)a?\(/i.test(v) || (/color|background|border|outline|fill|stroke/.test(d.prop) && /\b(black|white|red|blue|green|gray|grey|purple|orange)\b/i.test(v))) say('has a literal colour')
      if (d.prop === 'font-size' || (d.prop === 'font' && !/^(TOKEN|inherit)$/.test(v))) say('has a literal font size')
      if (/^(margin|padding|gap|row-gap|column-gap)/.test(d.prop) && /(^|[\s(-])\d*\.?\d+(px|rem|em)/.test(v)) say('has a literal space')
      if (/radius/.test(d.prop) && !/^(0|TOKEN|\s)+$/.test(v)) say('has a literal radius')
      if (/^(animation|transition)/.test(d.prop) && (/cubic-bezier|\bease\b|ease-in|ease-out|\blinear\b|steps\(/.test(v) || (/^(animation|transition)$/.test(d.prop) && v !== 'none' && !d.value.includes('var(--ease)')))) say('has a literal easing')
      if (/shadow/.test(d.prop) && !/^(TOKEN|none)$/.test(v)) say('has a literal shadow')
    })
  }
  for (const [k, v] of Object.entries(light)) if (flat(defined[k] ?? '') !== flat(v)) bad.push(`--${k} is ${defined[k]}, not ${v}`)
  for (const [k, v] of Object.entries(sizes)) if (!flat(defined[k] ?? '').includes(v)) bad.push(`--${k} is ${defined[k]}, not ${v}`)
  must(!bad.length, bad.slice(0, 14).join('\n'))
  return `${decls} declarations checked against ${Object.keys(light).length + Object.keys(sizes).length} documented token values`
})

await browser.close(); await server.close()
const failed = results.filter((r) => !r.ok)
console.log(`\n${results.length - failed.length} of ${results.length} checks passed${failed.length ? `. Failed: ${failed.map((f) => f.n).join(', ')}` : ''}`)
process.exit(failed.length ? 1 : 0)
