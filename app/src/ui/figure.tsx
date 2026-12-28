import { createContext, use, useEffect, useRef, useState, type ReactNode } from 'react'
import { formats, moment, type Format } from '../lib/format.ts'

export type Kind = 'measured' | 'estimated' | 'unverified' | 'stale'
/** Where a figure comes from: a result file or a stored record, its sample size, and when it ran. */
export interface Source { id: string; n: number; at: string; kind: Kind }

const Current = createContext<Source | null>(null)

export function Tag({ kind }: { kind: Kind }) {
  return <span className={`tag tag-${kind}`} data-provenance={kind}>{kind}</span>
}

export function Time({ at, className }: { at: string; className?: string }) {
  return <time className={className} dateTime={at}>{moment(at)}</time>
}
export const Ident = ({ children }: { children: ReactNode }) => <span data-ident="">{children}</span>

/** Every figure inside shares this source, and the source is printed with them. */
export function Group({ src, children, className, quiet }: { src: Source; children: ReactNode; className?: string; quiet?: boolean }) {
  return (
    <Current value={src}>
      <div data-figure-group="" className={className}>
        {children}
        <p className={quiet ? 'basis basis-quiet' : 'basis'}>
          <Tag kind={src.kind} />
          <span className="muted">Sample <Figure v={src.n} as="count" /></span>
          <span className="muted"><Ident>{src.id.replace(/^results\/(runs\/)?/, '').replace(/\.json$/, '')}</Ident></span>
          <Time at={src.at} className="muted" />
        </p>
      </div>
    </Current>
  )
}

const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches

/** Counts from the comparison value to the measured one. It never starts at zero unless the comparison was zero. */
function useCount(to: number, from: number | undefined) {
  const [v, set] = useState(from === undefined || still() ? to : from)
  const shown = useRef(v)
  useEffect(() => {
    const start = shown.current
    if (start === to) return
    if (still()) { shown.current = to; set(to); return }
    const slow = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--slow'))
    const began = performance.now()
    let frame = requestAnimationFrame(function tick(now) {
      const t = Math.min(1, Math.max(0, (now - began) / slow))
      shown.current = start + (to - start) * (1 - (1 - t) ** 3)
      if (t === 1) shown.current = to
      set(shown.current)
      if (t < 1) frame = requestAnimationFrame(tick)
    })
    // A hidden tab gets no frames, so the final value is set regardless.
    const settle = setTimeout(() => { cancelAnimationFrame(frame); shown.current = to; set(to) }, slow * 2)
    return () => { cancelAnimationFrame(frame); clearTimeout(settle) }
  }, [to])
  return v
}

export function Figure({ v, as, src, from, className }: { v: number; as: Format; src?: Source; from?: number; className?: string }) {
  const inherited = use(Current)
  const s = src ?? inherited
  if (!s) throw new Error('A figure was rendered without a source')
  const shown = useCount(v, from)
  return <span className={className} data-figure={as} data-value={v} data-source={s.id} data-n={s.n} data-at={s.at}>{formats[as](shown)}</span>
}

/** A share of a known number of askings, with the count it comes from. */
export function Share({ title, part, src, range, children }: { title: string; part: number; src: Source; range?: [number, number]; children: ReactNode }) {
  return (
    <Group src={src} className="pair">
      <h3 className="muted">{title}</h3>
      <p><Figure v={part / src.n} as="percent" className="figure" /></p>
      <p className="data"><Figure v={part} as="count" /> of <Figure v={src.n} as="count" /></p>
      {range && <p className="data muted">Likely range <Figure v={range[0]} as="percent" /> to <Figure v={range[1]} as="percent" /></p>}
      <p className="muted">{children}</p>
    </Group>
  )
}

interface PairProps { title: string; value: number; as: Format; than: string; base: number | null; src: Source | null; range?: [number, number]; empty?: ReactNode }
/** A result beside what it is compared with. Without a comparison there is no result to show. */
export function Pair({ title, value, as, than, base, src, range, empty }: PairProps) {
  if (base === null || src === null) {
    return <div className="pair"><h3 className="muted">{title}</h3><p className="muted">No baseline yet. {empty}</p></div>
  }
  return (
    <Group src={src} className="pair">
      <h3 className="muted">{title}</h3>
      <p><Figure v={value} as={as} from={base} className="figure" /></p>
      <p className="data">against <Figure v={base} as={as} /> {than}</p>
      {range && <p className="data muted">Likely range <Figure v={range[0]} as={as} /> to <Figure v={range[1]} as={as} /></p>}
    </Group>
  )
}
