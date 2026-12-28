/** Downloads the pinned public evaluation data and records exactly what was and was not obtained. */
import { mkdirSync, writeFileSync } from 'node:fs'

const HF = 'https://huggingface.co/datasets'
const pin = {
  afrimmlu: '96f247619673906ae4c321a3232afc67b98ea57e',
  belebele: 'c8e56b6fb6e58e7000e648ffb8828375ac7c059b',
}
mkdirSync('.data', { recursive: true })
const got: Record<string, unknown>[] = []
async function get(id: string, version: string, url: string, out: string, use: string) {
  const res = await fetch(url, { signal: AbortSignal.timeout(90_000) })
  const text = res.ok ? await res.text() : ''
  if (text) writeFileSync(`.data/${out}`, text)
  got.push({ dataset: id, version, file: url, status: res.status, rows: text ? text.trimEnd().split('\n').length : 0, use })
  return text
}
for (const l of ['eng', 'yor', 'ibo', 'hau']) {
  await get('masakhane/afrimmlu', pin.afrimmlu, `${HF}/masakhane/afrimmlu/resolve/${pin.afrimmlu}/data/${l}/test.tsv`, `afrimmlu-${l}.tsv`, 'general-knowledge control')
  await get('facebook/belebele', pin.belebele, `${HF}/facebook/belebele/resolve/${pin.belebele}/data/${l}_Latn.jsonl`, `belebele-${l}.jsonl`, 'token tax')
}
const mafand = 'https://raw.githubusercontent.com/masakhane-io/lafand-mt/main/data/json_files/en-pcm/test.json'
await get('masakhane/mafand (lafand-mt repository)', 'main', mafand, 'mafand-pcm.json', 'token tax, Nigerian Pidgin')

const unused = [
  { dataset: 'masakhane/afrixnli', reason: 'Reachable. Not used: it measures inference between sentences, not factual knowledge.', pidgin: false },
  { dataset: 'masakhane/afrimgsm', reason: 'Reachable. Not used: it measures arithmetic, not factual knowledge.', pidgin: false },
  { dataset: 'masakhane/masakhanews', reason: 'Reachable. Not used: topic classification, and the articles are not parallel across languages.', pidgin: true },
  { dataset: 'masakhane/afrisenti', reason: 'Reachable. Not used: sentiment, not parallel across languages.', pidgin: true },
  { dataset: 'masakhane/masakhaner2', reason: 'Reachable. Not used: entity tagging, not parallel across languages.', pidgin: true },
  { dataset: 'openlanguagedata/flores_plus', reason: 'Not obtained: access is gated behind an account. Belebele passages are drawn from the same source and are open.', pidgin: false },
]
writeFileSync('results/datasets.json', `${JSON.stringify({ checkedAt: new Date().toISOString(), used: got, unused }, null, 1)}\n`)
for (const g of got) console.log(g.status, g.rows, g.dataset, g.file)
