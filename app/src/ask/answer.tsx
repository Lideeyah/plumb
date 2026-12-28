import type { RequestBody } from '@plumb/serve'
import type { StoredRecord } from '@plumb/store'
import { useState, type FormEvent } from 'react'
import { day, HTML_LANG, LANGUAGE, path } from '../lib/format.ts'
import { changed, runtime } from '../lib/runtime.ts'
import { Tag, type Kind } from '../ui/figure.tsx'
import { Alert, asProblem, type Problem } from '../ui/problem.tsx'

const kindOf: Record<RequestBody['provenance'], Kind> = { verified: 'measured', stale: 'stale', unverified: 'unverified' }

/** One sentence, before the answer, saying how far to trust it. */
function trust(b: RequestBody): string {
  if (b.outcome === 'failed') return `${b.error!.message} ${b.error!.nextAction}`
  if (b.route === 'general') return 'We have not checked this answer. It came from a general model, and in our tests general models are often wrong about Nigeria. Confirm it with the office before you act on it.'
  if (b.provenance === 'stale') return 'Official pages disagree about this one. Confirm it with the office before you pay.'
  return 'We matched your question to this checked statement. Read it to be sure it is what you asked.'
}

function Origin({ source }: { source: { name: string; url: string; checkedAt: string } }) {
  return <p className="muted">Checked against <a href={source.url} target="_blank" rel="noreferrer" data-quoted="">{source.name}</a> on <time dateTime={source.checkedAt}>{day(source.checkedAt)}</time>.</p>
}

export function Answer({ record }: { record: StoredRecord<RequestBody> }) {
  const b = record.body
  const [open, setOpen] = useState(false)
  const near = b.route === 'general' ? runtime.closest(b.question, b.lang) : null
  return (
    <>
      <article className="card answer fade" aria-label="Answer">
        <p className="tags">
          {b.outcome === 'answered' && <Tag kind={kindOf[b.provenance]} />}
          <span className="tag tag-plain">{LANGUAGE[b.answerLang]}</span>
        </p>
        <p className="muted">{trust(b)}</p>
        {b.answerLang !== b.lang && <p className="muted">We only have this in {LANGUAGE[b.answerLang]} so far.</p>}
        {b.answer && <p className="lede" lang={HTML_LANG[b.answerLang]} data-quoted="">{b.answer}</p>}
        {b.note && <p className="muted" data-quoted="">{b.note}</p>}
        {b.source && <Origin source={b.source} />}
        {!open && <button type="button" className="quiet" onClick={() => setOpen(true)}>{b.outcome === 'answered' ? 'This is wrong' : 'I know the answer'}</button>}
        {open && <Composer record={record} onClose={() => setOpen(false)} />}
      </article>
      {near && (
        <aside className="card answer fade" aria-label="Closest checked statement">
          <p className="tags"><Tag kind="estimated" /><span className="tag tag-plain">{LANGUAGE[near.lang]}</span></p>
          <p className="muted">This is the closest thing we have checked. It may be about something else.</p>
          <p lang={HTML_LANG[near.lang]} data-quoted="">{near.text}</p>
          {near.document.note && <p className="muted" data-quoted="">{near.document.note}</p>}
          <Origin source={near.document.source} />
        </aside>
      )}
    </>
  )
}

function Composer({ record, onClose }: { record: StoredRecord<RequestBody>; onClose: () => void }) {
  const [problem, setProblem] = useState<Problem | null>(null)
  const [sent, setSent] = useState(false)
  async function send(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const form = new FormData(e.currentTarget)
    try {
      await runtime.correct({ requestId: record.id, proposed: String(form.get('proposed')), source: String(form.get('source')) })
      changed(); setSent(true); setProblem(null)
    } catch (err) { setProblem(asProblem(err)) }
  }
  if (sent) {
    return (
      <div className="composer fade" role="status">
        <p>Your correction is waiting to be checked. It changes no answer until someone confirms it with an official source and the fix passes a test.</p>
        <p><a href={path('instrument/corrections/')}>See it in the queue</a></p>
      </div>
    )
  }
  return (
    <form className="composer fade" onSubmit={(e) => void send(e)}>
      <label className="field">What is the correct answer?
        <textarea className="input" name="proposed" rows={2} autoFocus lang={HTML_LANG[record.body.lang]} />
      </label>
      <label className="field">Where can we check it? (optional)
        <input className="input" name="source" autoComplete="off" />
      </label>
      <p>Someone has to confirm this on an official page before it can change any answer. If you leave the source out, they still have to find one first. Until then it waits in a queue kept in this browser.</p>
      {problem && <Alert problem={problem} />}
      <div className="actions"><button className="button primary">Send correction</button><button type="button" className="button" onClick={onClose}>Cancel</button></div>
    </form>
  )
}
