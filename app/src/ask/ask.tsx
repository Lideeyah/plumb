import { CORPUS, LANGS, type Lang } from '@plumb/corpus'
import type { RequestBody } from '@plumb/serve'
import type { StoredRecord } from '@plumb/store'
import { useRef, useState, type FormEvent } from 'react'
import { HTML_LANG, LANGUAGE, path } from '../lib/format.ts'
import { changed, runtime } from '../lib/runtime.ts'
import { Mark } from '../ui/mark.tsx'
import { Alert, asProblem, type Problem } from '../ui/problem.tsx'
import { Answer } from './answer.tsx'

const EXAMPLES = ['nin-cost', 'nysc-camp', 'dl-validity']
const examples = (lang: Lang) => EXAMPLES.map((id) => CORPUS.questions.find((q) => q.docId === id && q.lang === lang)!.text)
const firstLang = (): Lang => {
  const saved = localStorage.getItem('plumb:lang') as Lang | null
  return saved && LANGS.includes(saved) ? saved : 'en'
}

export function Ask() {
  const [lang, setLang] = useState(firstLang)
  const [question, setQuestion] = useState('')
  const [stage, setStage] = useState<'idle' | 'checking' | 'outside'>('idle')
  const [answer, setAnswer] = useState<StoredRecord<RequestBody> | null>(null)
  const [problem, setProblem] = useState<Problem | null>(null)
  const box = useRef<HTMLTextAreaElement>(null)

  async function ask(text: string) {
    if (stage !== 'idle') return
    setStage('checking'); setProblem(null); setAnswer(null)
    try {
      setAnswer(await runtime.ask({ question: text, lang, key: crypto.randomUUID(), onEscalate: () => setStage('outside') }))
      changed()
    } catch (e) { setProblem(asProblem(e)); box.current?.focus() }
    setStage('idle')
  }
  const submit = (e: FormEvent) => { e.preventDefault(); void ask(question) }
  const choose = (next: Lang) => { setLang(next); localStorage.setItem('plumb:lang', next) }

  return (
    <div className="column">
      <header className="enter">
        <span className="brand"><Mark size={20} /><span className="wordmark">plumb</span></span>
        <label className="language"><span className="sr">Language</span>
          <select className="input" value={lang} onChange={(e) => choose(e.target.value as Lang)}>
            {LANGS.map((l) => <option key={l} value={l}>{LANGUAGE[l]}</option>)}
          </select>
        </label>
      </header>
      <main>
        <h1 className="enter" style={{ '--i': 1 }}>Ask how to get it done in Nigeria</h1>
        <p className="muted enter" style={{ '--i': 2 }}>NIN, voting, NYSC, JAMB, driver’s licence, business names and more. Every answer says whether we checked it, and where. <a href={path('instrument/')}>See how often we are right, and how we fix mistakes.</a></p>
        <form className="enter" style={{ '--i': 3 }} onSubmit={submit}>
          <label className="field">Your question
            <textarea ref={box} className="input" rows={2} maxLength={500} lang={HTML_LANG[lang]} value={question} onChange={(e) => setQuestion(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void ask(question) } }} />
          </label>
          <button className="button primary" disabled={stage !== 'idle'}>{stage === 'idle' ? 'Ask' : 'Looking'}</button>
          <p className="hint muted">If we have nothing checked, your question goes to an outside service. Leave out names and ID numbers.</p>
        </form>
        <div aria-live="polite">
          {problem && <Alert problem={problem} />}
          {stage !== 'idle' && (
            <div className="card loading fade"><p className="muted">{stage === 'checking' ? 'Looking through our checked answers.' : 'We have nothing checked for this yet, so we are asking outside. This can take up to a minute.'}</p></div>
          )}
          {answer && <Answer key={answer.id} record={answer} />}
        </div>
        {!answer && stage === 'idle' && (
          <section className="examples enter" style={{ '--i': 4 }} aria-label="Example questions">
            <h2 className="label muted">People ask</h2>
            <ul>{examples(lang).map((q) => (
              <li key={q}><button type="button" className="example" lang={HTML_LANG[lang]} data-quoted="" onClick={() => { setQuestion(q); void ask(q) }}>{q}</button></li>
            ))}</ul>
          </section>
        )}
      </main>
    </div>
  )
}
