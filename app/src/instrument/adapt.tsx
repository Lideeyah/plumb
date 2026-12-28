import { useEffect, useState, useSyncExternalStore } from 'react'
import type { GateBody, RunBody, ServingBody } from '@plumb/serve'
import type { StoredRecord } from '@plumb/store'
import { changed, runtime, store } from '../lib/runtime.ts'
import { gates, recordSource, runs } from '../lib/stats.ts'
import { Figure, Group, Ident, Pair, Time } from '../ui/figure.tsx'
import { Alert, asProblem, type Problem } from '../ui/problem.tsx'
import { Go, Head, Panel } from './shell.tsx'

/** Kept outside the page, so changing route does not lose sight of a run. */
let job: { step: string; began: number } | null = null
let failed: Problem | null = null
const watchers = new Set<() => void>()
const tell = () => { for (const w of watchers) w() }
async function start() {
  if (job) return
  failed = null; job = { step: 'Starting', began: Date.now() }; tell()
  try {
    await runtime.adapt(async (step) => { job = { ...job!, step }; tell(); await new Promise((r) => setTimeout(r, 30)) })
  } catch (e) { failed = asProblem(e) }
  job = null; changed(); tell()
}
const useJob = () => useSyncExternalStore((w) => { watchers.add(w); return () => watchers.delete(w) }, () => job)

const Name = ({ id }: { id: string }) => (id === 'general' ? 'the general model alone' : <Ident>{id}</Ident>)

export function Adapt() {
  const running = useJob()
  const [problem, setProblem] = useState<Problem | null>(null)
  const history = gates(), latest = history.at(-1), run = runs().at(-1)
  const waiting = store.list('correction').filter((c) => runtime.correctionState(c.id) === 'admitted').length
  const previous = runtime.previousId()
  const rollBack = async () => {
    try { await runtime.rollBack('Rolled back by hand from the instrument'); setProblem(null); changed() } catch (e) { setProblem(asProblem(e)) }
  }
  return (
    <>
      <Head title="Adapt" action={<button type="button" className="button primary" disabled={running !== null} onClick={() => void start()}>{running ? 'Adapting' : 'Run adaptation'}</button>}>
        Builds a new version from checked statements and admitted corrections, then makes it win its place.
      </Head>
      {running && <Progress job={running} />}
      {(failed ?? problem) && <Alert problem={(failed ?? problem)!} />}
      {waiting > 0 && !running && <p className="notice enter"><Count n={waiting} /> ready for the next run.</p>}
      <div className="pairs enter" style={{ '--i': 1 }}>
        <Pair title="Newest candidate, right answers" as="percent" value={latest?.body.candidate.accuracy ?? 0} base={latest?.body.incumbent.accuracy ?? null} than={latest?.body.incumbent.id === 'general' ? 'for the general model alone' : 'for the version serving then'} src={latest ? recordSource(latest, latest.body.evaluation.n) : null} />
        <Pair title="Newest candidate, cost per thousand" as="perThousand" value={latest?.body.candidate.costPerTaskUsd ?? 0} base={latest?.body.incumbent.costPerTaskUsd ?? null} than={latest?.body.incumbent.id === 'general' ? 'for the general model alone' : 'for the version serving then'} src={latest ? recordSource(latest, latest.body.evaluation.n) : null} />
      </div>
      <Panel i={2} title="Gate decisions" about="A candidate replaces what is serving only if it wins more held-out questions than it loses, at no higher cost. Refusals stay on the record.">
        <div className="gates">{history.toReversed().map((g) => <Gate key={g.id} gate={g} />)}</div>
        {!history.length && <p className="muted">No candidate has reached the gate yet.</p>}
      </Panel>
      <Panel i={3} title="Runs">
        <Timeline />
        {previous !== null && (
          <div className="controls"><button type="button" className="button" onClick={() => void rollBack()}>Roll back</button><p className="muted">Goes back to <Name id={previous} />.</p></div>
        )}
      </Panel>
      {run && <Learned run={run} />}
    </>
  )
}

function Count({ n }: { n: number }) {
  const at = store.list('correction-status').at(-1)!
  return <Group quiet src={{ id: at.id, n, at: at.at, kind: 'measured' }}><p><Figure v={n} as="count" /> admitted {n === 1 ? 'correction is' : 'corrections are'}</p></Group>
}

function Progress({ job: j }: { job: { step: string; began: number } }) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 100); return () => clearInterval(t) }, [])
  return <div className="panel loading fade" role="status"><p>{j.step}</p><p className="data muted">Elapsed <time>{((now - j.began) / 1000).toFixed(1)} s</time></p></div>
}

function Gate({ gate }: { gate: StoredRecord<GateBody> }) {
  const g = gate.body, passed = g.verdict === 'passed'
  return (
    <article className={`gate gate-${g.verdict}`} aria-label={`Gate ${g.verdict}`}>
      <div className="gate-head"><h3><Ident>{g.candidate.id}</Ident></h3><p className="verdict fade">{passed ? 'PASSED' : 'FAILED'}</p></div>
      <Group src={recordSource(gate, g.evaluation.n)}>
        <dl className="facts">
          <div><dt>Candidate</dt><dd><Figure v={g.candidate.accuracy} as="percent" /> right</dd></div>
          <div><dt>Against <Name id={g.incumbent.id} /></dt><dd><Figure v={g.incumbent.accuracy} as="percent" /> right</dd></div>
          <div><dt>Questions won and lost</dt><dd><Figure v={g.wins} as="count" /> won, <Figure v={g.losses} as="count" /> lost</dd></div>
          <div><dt>Net wins needed</dt><dd><Figure v={g.threshold.minNetWins} as="count" />, got <Figure v={g.net} as="count" /></dd></div>
          <div><dt>{passed ? 'Passed by' : 'Failed by'}</dt><dd><Figure v={Math.abs(g.marginNet)} as="count" /> net, <Figure v={g.marginPoints} as="points" /></dd></div>
          <div><dt>Chance of this split by luck</dt><dd><Figure v={g.signTestP} as="chance" /></dd></div>
          <div><dt>Cost per thousand</dt><dd><Figure v={g.candidate.costPerTaskUsd} as="perThousand" /> against <Figure v={g.incumbent.costPerTaskUsd} as="perThousand" /></dd></div>
          <div><dt>Corpus</dt><dd><Ident>{g.evaluation.version}</Ident></dd></div>
        </dl>
        {!passed && <p>{g.reasons.join('. ')}. Nothing changed for people asking.</p>}
      </Group>
    </article>
  )
}

function Timeline() {
  const events = store.all().filter((r) => r.kind === 'run' || (r.kind === 'serving' && (r.body as ServingBody).action !== 'promoted')).toReversed()
  if (!events.length) return <p className="muted">No runs yet.</p>
  const serving = runtime.servingId()
  const undone = (id: string, seq: number) => store.list<ServingBody>('serving').some((s) => s.seq > seq && s.body.action !== 'promoted' && s.body.from === id) && serving !== id
  return (
    <div className="scroll" tabIndex={0} role="region" aria-label="Runs">
      <table className="timeline"><thead><tr><th scope="col">When</th><th scope="col">Version</th><th scope="col">Corpus</th><th scope="col">Adapter</th><th scope="col">Corrections in it</th><th scope="col">Outcome</th></tr></thead>
        <tbody>{events.map((e) => {
          if (e.kind === 'serving') {
            const s = e.body as ServingBody
            return <tr key={e.id}><td><Time at={e.at} /></td><td><Ident>{s.from}</Ident></td><td colSpan={3} data-quoted="">{s.cause}</td><td className="wrong">{s.action === 'demoted' ? 'Demoted' : 'Rolled back'} to <Name id={s.to} /></td></tr>
          }
          const r = e as StoredRecord<RunBody>, id = r.body.artefact.id
          const gate = gates().find((g) => g.body.runId === r.id)
          const gone = undone(id, r.seq)
          return (
            <tr key={r.id} className={gone ? 'undone' : undefined}><td><Time at={r.at} /></td><td><Ident>{id}</Ident></td><td><Ident>{r.body.corpusVersion}</Ident></td>
              <td data-adapter={r.body.adapter}>{r.body.adapter === 'platform' ? 'Adaption platform' : 'Open'}{r.body.fallback && <span className="muted" data-quoted="">, after the platform did not finish: {r.body.fallback.reason}</span>}</td>
              <td>{r.body.correctionIds.length ? r.body.correctionIds.map((c) => <Go key={c} to="instrument/corrections/"><Ident>{c.replace('correction-', '').slice(0, 6)}</Ident> </Go>) : 'None'}</td>
              <td className={gate?.body.verdict === 'passed' ? 'right' : 'wrong'}>{gate?.body.verdict === 'passed' ? (serving === id ? 'Passed, serving' : gone ? 'Passed, rolled back' : 'Passed, replaced') : 'Failed the gate'}</td></tr>
          )
        })}</tbody></table>
    </div>
  )
}

const SIGNAL = { word: 'Shared words', gram: 'Shared letter runs', coverage: 'Share of the question covered', kind: 'Kind of question', example: 'Likeness to a training question', name: 'Office named' }
function Learned({ run }: { run: StoredRecord<RunBody> }) {
  const a = run.body.artefact
  return (
    <Panel i={4} title="What the newest run learned" about={a.description}>
      <Group src={recordSource(run, a.training.questions)}>
        <dl className="facts">
          <div><dt>Training questions matched to the right statement</dt><dd><Figure v={a.training.correctInTraining} as="count" /> of <Figure v={a.training.questions} as="count" /></dd></div>
          <div><dt>Settings tried</dt><dd><Figure v={a.training.evaluations} as="count" /></dd></div>
          <div><dt>Answers alone when at least this sure</dt><dd><Figure v={a.threshold} as="percent" /></dd></div>
          <div><dt>Checked statements</dt><dd><Figure v={a.documentIds.length + a.correctionDocuments.length} as="count" /></dd></div>
          {(Object.keys(SIGNAL) as (keyof typeof SIGNAL)[]).map((k) => <div key={k}><dt>{SIGNAL[k]}, weight</dt><dd><Figure v={a.weights[k]} as="weight" /></dd></div>)}
        </dl>
      </Group>
    </Panel>
  )
}
