/**
 * Append-only record store. Records are never edited or removed: a rollback, a
 * demotion and an admission are each a new record that refers to an old one.
 * Every record carries the hash of the record before it, so a changed history
 * is detectable by `verifyChain`.
 */
export type RecordKind =
  | 'run' | 'gate' | 'serving' | 'request' | 'correction' | 'correction-status' | 'measurement' | 'retirement'

export interface StoredRecord<T = unknown> {
  id: string
  seq: number
  kind: RecordKind
  at: string
  body: T
  prev: string
  hash: string
}

export interface Backend {
  load(): StoredRecord[]
  save(records: StoredRecord[]): void
}

export class MemoryBackend implements Backend {
  private records: StoredRecord[]
  constructor(initial: StoredRecord[] = []) { this.records = initial }
  load() { return [...this.records] }
  save(records: StoredRecord[]) { this.records = [...records] }
}

export async function sha256(text: string): Promise<string> {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('')
}

const GENESIS = '0'.repeat(64)

function payload(r: Omit<StoredRecord, 'hash'>): string {
  return JSON.stringify([r.id, r.seq, r.kind, r.at, r.body, r.prev])
}

export class Store {
  private backend: Backend
  private queue: Promise<unknown> = Promise.resolve()
  constructor(backend: Backend) { this.backend = backend }

  /** Writes are serialised so two callers cannot claim the same sequence number. */
  append<T>(kind: RecordKind, body: T, opts: { id?: string; at?: string } = {}): Promise<StoredRecord<T>> {
    const task = this.queue.then(async () => {
      const records = this.backend.load()
      if (opts.id) {
        const existing = records.find((r) => r.id === opts.id)
        if (existing) return existing as StoredRecord<T>
      }
      const last = records.at(-1)
      const seq = (last?.seq ?? 0) + 1
      const base = {
        id: opts.id ?? `${kind}-${seq}-${crypto.randomUUID().slice(0, 8)}`,
        seq, kind, at: opts.at ?? new Date().toISOString(), body, prev: last?.hash ?? GENESIS,
      }
      const record: StoredRecord<T> = { ...base, hash: await sha256(payload(base)) }
      this.backend.save([...records, record])
      return record
    })
    this.queue = task.catch(() => undefined)
    return task
  }

  all(): StoredRecord[] { return this.backend.load() }
  list<T>(kind: RecordKind): StoredRecord<T>[] {
    return this.backend.load().filter((r) => r.kind === kind) as StoredRecord<T>[]
  }
  get<T>(id: string): StoredRecord<T> | undefined {
    return this.backend.load().find((r) => r.id === id) as StoredRecord<T> | undefined
  }
  async verifyChain(): Promise<{ ok: boolean; brokenAt?: string }> {
    let prev = GENESIS
    for (const r of this.backend.load()) {
      const { hash, ...rest } = r
      if (r.prev !== prev || (await sha256(payload(rest))) !== hash) return { ok: false, brokenAt: r.id }
      prev = hash
    }
    return { ok: true }
  }
}
