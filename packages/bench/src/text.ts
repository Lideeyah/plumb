/** Lower-case, strip tone marks and dots, and unify apostrophes, so ọ̀fẹ́ and ofe compare equal. */
export function fold(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[‘’ʼ`´]/g, "'")
    .replace(/ɗ/g, 'd').replace(/ɓ/g, 'b').replace(/ƙ/g, 'k').replace(/ƴ/g, 'y')
}

export function words(text: string): string[] {
  return fold(text).match(/[a-z0-9]+/g) ?? []
}

/** Deterministic generator, so every sample is reproducible from its seed. */
export function rng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function sample<T>(items: readonly T[], n: number, seed: number): T[] {
  const pool = [...items]
  const next = rng(seed)
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1))
    ;[pool[i], pool[j]] = [pool[j]!, pool[i]!]
  }
  return pool.slice(0, n)
}
