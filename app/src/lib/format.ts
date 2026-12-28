const nf = (min: number, max = min) => new Intl.NumberFormat('en-GB', { minimumFractionDigits: min, maximumFractionDigits: max })
export const formats = {
  percent: (v: number) => `${nf(1).format(v * 100)}%`,
  points: (v: number) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${nf(1).format(Math.abs(v))} pts`,
  count: (v: number) => nf(0).format(v),
  signed: (v: number) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${nf(0).format(Math.abs(v))}`,
  times: (v: number) => `${nf(2).format(v)}×`,
  weight: (v: number) => nf(2).format(v),
  chance: (v: number) => (v < 0.001 ? '<0.001' : nf(3).format(v)),
  /** Cost per task is a tiny fraction of a cent, so it is shown per thousand questions. */
  perThousand: (v: number) => `$${nf(4).format(v * 1000)}`,
  usd: (v: number) => `$${nf(4).format(v)}`,
  tokens: (v: number) => nf(0).format(v),
  ms: (v: number) => (v < 1 ? '<1 ms' : v < 1000 ? `${nf(0).format(v)} ms` : `${nf(1).format(v / 1000)} s`),
} as const
export type Format = keyof typeof formats

export const LANGUAGE = { en: 'English', pcm: 'Pidgin', yo: 'Yoruba', ig: 'Igbo', ha: 'Hausa' } as const
/** Language tags for the browser, so screen readers and hyphenation use the right one. */
export const HTML_LANG = { en: 'en-NG', pcm: 'pcm', yo: 'yo', ig: 'ig', ha: 'ha' } as const
export const day = (iso: string) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Africa/Lagos' }).format(new Date(iso))
export const moment = (iso: string) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Lagos' }).format(new Date(iso))
export const path = (to: string) => `${import.meta.env.BASE_URL}${to}`
