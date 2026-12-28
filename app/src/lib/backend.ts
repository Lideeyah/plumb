import type { Backend, StoredRecord } from '@plumb/store'

/**
 * Keeps this browser's own records after the shipped history. If a newer history
 * ships, records that were chained to the old one no longer fit and start again.
 */
export class LocalBackend implements Backend {
  readonly key: string
  private seed: StoredRecord[]
  private raw: string | null = null
  private parsed: StoredRecord[] = []
  constructor(seed: StoredRecord[]) { this.seed = seed; this.key = `plumb:records:${seed.at(-1)?.hash.slice(0, 12) ?? 'empty'}` }
  load(): StoredRecord[] {
    const raw = localStorage.getItem(this.key)
    if (raw !== this.raw) { this.raw = raw; this.parsed = raw ? JSON.parse(raw) as StoredRecord[] : [] }
    return [...this.seed, ...this.parsed]
  }
  save(records: StoredRecord[]) { localStorage.setItem(this.key, JSON.stringify(records.slice(this.seed.length))) }
}
