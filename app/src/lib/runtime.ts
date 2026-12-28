import { keylessGeneral, type Provider, type ResultFile } from '@plumb/bench'
import { CORPUS, GROUND_TRUTH } from '@plumb/corpus'
import { Runtime } from '@plumb/serve'
import { Store, type StoredRecord } from '@plumb/store'
import { useSyncExternalStore } from 'react'
import history from '../../../results/records.json'
import { LocalBackend } from './backend.ts'

const files = import.meta.glob<ResultFile>('../../../results/runs/*-general-civic.json', { eager: true, import: 'default' })
/** The newest recorded run of the general model over the held-out questions. */
export const [generalPath, generalFile] = (([path, file]) => [path.replace(/^.*?results\//, 'results/'), file] as const)(
  Object.entries(files).sort(([a], [b]) => a.localeCompare(b)).at(-1)!)

const LAST = 'plumb:last-outside'
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))
/** The free tier takes one question at a time, so this browser waits its turn before asking again. */
function paced(p: Provider): Provider {
  return {
    ...p,
    async complete(...args) {
      const gap = Number(localStorage.getItem(LAST) ?? 0) + p.minIntervalMs - Date.now()
      if (gap > 0) await wait(Math.min(gap, p.minIntervalMs))
      try { return await p.complete(...args) } finally { localStorage.setItem(LAST, String(Date.now())) }
    },
  }
}

export const provider = paced(keylessGeneral())
const backend = new LocalBackend((history as unknown as { records: StoredRecord[] }).records)
export const store = new Store(backend)
export const runtime = new Runtime({ store, corpus: CORPUS, items: GROUND_TRUTH, general: generalFile, provider, seed: generalFile.seed })
/** Everything recorded in this browser comes after this point. */
export const shippedThrough = history.records.at(-1)!.seq

const listeners = new Set<() => void>()
let version = 0
export const changed = () => { version++; for (const l of listeners) l() }
addEventListener('storage', (e) => { if (e.key === backend.key) changed() })

/** Re-renders when a record is added here or in another tab. */
export const useRecords = () => useSyncExternalStore((l) => { listeners.add(l); return () => listeners.delete(l) }, () => version)
