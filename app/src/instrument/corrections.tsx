import { LANGS, type Lang } from '@plumb/corpus'
import type { CorrectionBody, CorrectionState, CorrectionStatusBody, RetirementBody, RunBody } from '@plumb/serve'
import type { StoredRecord } from '@plumb/store'
import { useState, type FormEvent } from 'react'
import { HTML_LANG, LANGUAGE, path } from '../lib/format.ts'
import { startPending, useJob } from '../lib/job.ts'
import { changed, runtime, store } from '../lib/runtime.ts'
import { Figure, Group, Ident, Time } from '../ui/figure.tsx'
import { Alert, asProblem, type Problem } from '../ui/problem.tsx'
import { Progress } from './adapt.tsx'
import { Go, Head, Panel } from './shell.tsx'

const STATE: Record<CorrectionState, { word: string; tone: string }> = {
  waiting: { word: 'Waiting for review', tone: 'watch' }, admitted: { word: 'Admitted, not in use yet', tone: 'watch' },
  'in use': { word: 'In use', tone: 'pass' }, rejected: { word: 'Rejected', tone: 'fail' },
}

export function Corrections() {
  const queue = store.list<CorrectionBody>('correction').toReversed()
  const waiting = queue.filter((c) => runtime.correctionState(c.id) === 'waiting').length
  const retired = store.list<RetirementBody>('retirement')
  const last = queue[0]
  const { job, failed } = useJob()
  return (
    <>
      <Head title="Corrections">People mark answers wrong. Nothing they send changes an answer until it is confirmed here against a source. Admitting it starts an adaptation run by itself, and the gate decides whether the new version serves.</Head>
      {job && <Progress job={job} />}
      {failed && <Alert problem={failed} />}
      <Panel i={1} title="Queue" about="Kept in this browser only.">
        {last ? (
          <>
            <Group src={{ id: last.id, n: queue.length, at: last.at, kind: 'measured' }}><p><Figure v={waiting} as="count" /> of <Figure v={queue.length} as="count" /> waiting for review.</p></Group>
            <ul className="queue">{queue.map((c) => <Item key={c.id} correction={c} />)}</ul>
          </>
        ) : <p className="muted">No corrections yet. <a href={path('')}>Ask a question</a>, then choose “This is wrong”.</p>}
      </Panel>
      {retired.length > 0 && (
        <Panel i={2} title="Retired questions" about="Once a correction teaches the answer to a held-out question, that question can no longer test anything. It leaves the gate.">
          <ul className="plain">{retired.map((r) => <li key={r.id}><Ident>{r.body.itemId}</Ident> <span className="muted">{r.body.reason}, <Time at={r.at} /></span></li>)}</ul>
        </Panel>
      )}
    </>
  )
}

function Item({ correction: c }: { correction: StoredRecord<CorrectionBody> }) {
  const state = runtime.correctionState(c.id)
  const decided = store.list<CorrectionStatusBody>('correction-status').find((s) => s.body.correctionId === c.id)
  const [open, setOpen] = useState(false)
  const { job } = useJob()
  // Until the gate has decided, the run is still going.
  const tried = !job && store.list<RunBody>('run').some((r) => r.body.correctionIds.includes(c.id))
  return (
    <li className="correction">
      <p className="tags"><span className={`tag state-${STATE[state].tone}`}>{STATE[state].word}</span><span className="tag tag-plain">{LANGUAGE[c.body.lang]}</span><Time at={c.at} className="muted" /><span className="muted"><Ident>{c.id.replace('correction-', '').slice(0, 6)}</Ident></span></p>
      <h3 data-quoted="" lang={HTML_LANG[c.body.lang]}>{c.body.question}</h3>
      <dl className="compare">
        <div><dt>Answer given</dt><dd data-quoted="" lang={HTML_LANG[c.body.lang]}>{c.body.givenAnswer || 'None'}</dd></div>
        <div><dt>Proposed</dt><dd data-quoted="" lang={HTML_LANG[c.body.lang]}>{c.body.proposed}</dd></div>
        <div><dt>Source offered</dt><dd data-quoted="">{c.body.source ?? 'None'}</dd></div>
        {decided && <div><dt>{decided.body.status === 'admitted' ? 'Confirmed by' : 'Reason'}</dt><dd data-quoted="">{decided.body.document ? <a href={decided.body.document.source.url} target="_blank" rel="noreferrer">{decided.body.document.source.name}</a> : decided.body.reason}</dd></div>}
      </dl>
      {state === 'waiting' && !open && <button type="button" className="button" onClick={() => setOpen(true)}>Review</button>}
      {state === 'waiting' && open && <Review correction={c} />}
      {state === 'admitted' && <p>{tried ? 'A version with it was built and is not serving. The reason is in the record.' : 'A new version with it is being built and tested.'} <Go to="instrument/adapt/">See the gate</Go></p>}
      {state === 'in use' && <p>The version with it won at the gate and is serving. <Go to="instrument/adapt/">See the gate</Go></p>}
    </li>
  )
}

function Review({ correction: c }: { correction: StoredRecord<CorrectionBody> }) {
  const [problem, setProblem] = useState<Problem | null>(null)
  const offered = c.body.source && /^https?:/.test(c.body.source) ? c.body.source : ''
  async function admit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const f = new FormData(e.currentTarget), get = (k: string) => String(f.get(k) ?? '')
    try {
      await runtime.admit(c.id, { sourceName: get('sourceName'), sourceUrl: get('sourceUrl'), statement: get('statement'), mustContain: get('mustContain'), checkQuestion: get('checkQuestion'), checkLang: get('checkLang') as Lang })
      changed(); startPending()
    } catch (err) { setProblem(asProblem(err)) }
  }
  async function reject(e: React.MouseEvent<HTMLButtonElement>) {
    const reason = String(new FormData(e.currentTarget.form!).get('reason') ?? '')
    try { await runtime.reject(c.id, reason); changed() } catch (err) { setProblem(asProblem(err)) }
  }
  return (
    <form className="review fade" onSubmit={(e) => void admit(e)}>
      <label className="field">Address of the page that proves it<input className="input" name="sourceUrl" type="text" inputMode="url" defaultValue={offered} autoFocus /></label>
      <label className="field">Whose page it is<input className="input" name="sourceName" /></label>
      <label className="field wide">The statement people will see<textarea className="input" name="statement" rows={2} defaultValue={c.body.proposed} lang={HTML_LANG[c.body.lang]} /></label>
      <label className="field">What a right answer must contain<input className="input" name="mustContain" /><span className="hint">The amount, number, date or name that makes it right.</span></label>
      <label className="field">Language of the check question<select className="input" name="checkLang" defaultValue={c.body.lang}>{LANGS.map((l) => <option key={l} value={l}>{LANGUAGE[l]}</option>)}</select></label>
      <label className="field wide">The same question in different words<textarea className="input" name="checkQuestion" rows={2} /><span className="hint">Only the gate sees this. It joins the questions the next version is tested on.</span></label>
      {problem && <div className="wide"><Alert problem={problem} /></div>}
      <div className="controls wide"><button className="button primary">Admit correction</button></div>
      <label className="field">Reason, if you reject it<input className="input" name="reason" /></label>
      <div className="controls"><button type="button" className="button" onClick={(e) => void reject(e)}>Reject</button></div>
    </form>
  )
}
