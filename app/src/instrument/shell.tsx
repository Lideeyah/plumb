import { useEffect, useState, type MouseEvent, type ReactNode } from 'react'
import { path } from '../lib/format.ts'
import { runtime, useRecords } from '../lib/runtime.ts'
import { runs } from '../lib/stats.ts'
import { Ident } from '../ui/figure.tsx'
import { Mark } from '../ui/mark.tsx'
import { Adapt } from './adapt.tsx'
import { Baseline } from './baseline.tsx'
import { Corrections } from './corrections.tsx'
import { Serve } from './serve.tsx'

const ROUTES = [
  { to: 'instrument/', name: 'Baseline', Page: Baseline }, { to: 'instrument/adapt/', name: 'Adapt', Page: Adapt },
  { to: 'instrument/serve/', name: 'Serve', Page: Serve }, { to: 'instrument/corrections/', name: 'Corrections', Page: Corrections },
]
const here = () => ROUTES.findLast((r) => location.pathname.startsWith(path(r.to))) ?? ROUTES[0]!
export function go(to: string) { history.pushState(null, '', path(to)); dispatchEvent(new PopStateEvent('popstate')); scrollTo(0, 0) }
/** A link that changes route without losing a run in progress. */
export function Go({ to, children, className, current }: { to: string; children: ReactNode; className?: string; current?: boolean }) {
  const follow = (e: MouseEvent) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button) return; e.preventDefault(); go(to) }
  return <a href={path(to)} className={className} onClick={follow} aria-current={current ? 'page' : undefined}>{children}</a>
}

export function Instrument() {
  useRecords()
  const [route, setRoute] = useState(here)
  const [dark, setDark] = useState(document.documentElement.dataset.theme === 'dark')
  useEffect(() => { const f = () => setRoute(here()); addEventListener('popstate', f); return () => removeEventListener('popstate', f) }, [])
  useEffect(() => { document.title = `${route.name} · plumb` }, [route])
  const toggle = () => {
    if (dark) delete document.documentElement.dataset.theme
    else document.documentElement.dataset.theme = 'dark'
    localStorage.setItem('plumb:theme', dark ? 'light' : 'dark'); setDark(!dark)
  }
  const id = runtime.servingId()
  const run = runs().findLast((r) => r.body.artefact.id === id)
  return (
    <div className="shell">
      <header className="rail">
        <span className="brand"><Mark size={20} /><span className="wordmark">plumb</span></span>
        <nav aria-label="Instrument">{ROUTES.map((r) => <Go key={r.to} to={r.to} current={r === route}>{r.name}</Go>)}</nav>
        <div className="rail-foot">
          <a href={path('')}>Ask a question</a>
          <button type="button" className="quiet" onClick={toggle}>{dark ? 'Light' : 'Dark'} view</button>
          <div className="now"><p className="label muted">Serving now</p>
            {run ? <><p className="data"><Ident>{id}</Ident></p><p className="data muted"><Ident>{run.body.corpusVersion}</Ident></p></> : <p>The general model alone</p>}
          </div>
        </div>
      </header>
      <main key={route.to}><route.Page /></main>
    </div>
  )
}

export function Head({ title, children, action }: { title: string; children: ReactNode; action?: ReactNode }) {
  return <div className="head enter"><div><h1>{title}</h1><p className="muted">{children}</p></div>{action}</div>
}
export function Panel({ title, about, i, children, busy }: { title: string; about?: ReactNode; i: number; children: ReactNode; busy?: boolean }) {
  return (
    <section className={busy ? 'panel enter loading' : 'panel enter'} style={{ '--i': i }}>
      <h2>{title}</h2>{about && <p className="muted about">{about}</p>}{children}
    </section>
  )
}
