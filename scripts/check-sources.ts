/** Fetches every cited page and confirms each item's phrase and key are on it. */
import { writeFileSync } from 'node:fs'
import { RAW_ITEMS } from '../packages/corpus/src/items.ts'
import type { SourceCheck } from '../packages/corpus/src/types.ts'
import { grade } from '../packages/bench/src/grade.ts'

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', rsquo: '’', lsquo: '‘', '#8211': '–', '#8217': '’' }
export function pageText(html: string): string {
  return html
    .replace(/<(script|style|noscript)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]+>/g, ' ')
    .replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e: string) =>
      ENTITIES[e] ?? (e.startsWith('#x') ? String.fromCodePoint(parseInt(e.slice(2), 16)) : e.startsWith('#') ? String.fromCodePoint(Number(e.slice(1))) : m))
    .replace(/\s+/g, ' ')
}
const squash = (t: string) => t.toLowerCase().replace(/[‘’]/g, "'").replace(/\s+/g, '')

const cache = new Map<string, { status: number; text: string }>()
async function page(url: string) {
  const hit = cache.get(url)
  if (hit) return hit
  let out = { status: 0, text: '' }
  for (let attempt = 0; attempt < 3 && !out.text; attempt++) {
    try {
      const res = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0 (compatible; source-checker)' }, signal: AbortSignal.timeout(45_000) })
      out = { status: res.status, text: res.ok ? pageText(await res.text()) : '' }
    } catch { await new Promise((r) => setTimeout(r, 2000)) }
  }
  cache.set(url, out)
  return out
}

const checks: SourceCheck[] = []
for (const item of RAW_ITEMS) {
  const p = await page(item.url)
  const other = item.conflict ? await page(item.conflict.url) : null
  checks.push({
    id: item.id, url: item.url, httpStatus: p.status,
    evidenceFound: squash(p.text).includes(squash(item.evidence)),
    keyFound: grade(p.text, item.key),
    conflictFound: other ? squash(other.text).includes(squash(item.conflict!.evidence)) : null,
  })
}
writeFileSync('results/source-checks.json', `${JSON.stringify({ checkedAt: new Date().toISOString(), checks }, null, 1)}\n`)
const bad = checks.filter((c) => !c.evidenceFound || !c.keyFound || c.conflictFound === false)
console.log(`${checks.length - bad.length} of ${checks.length} items confirmed on ${cache.size} live pages.`)
for (const b of bad) console.log('NOT CONFIRMED', JSON.stringify(b))
process.exitCode = bad.length ? 1 : 0
