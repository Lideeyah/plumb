import { BATCH_SYSTEM, runBench, sample, grade, type Effect, type ResultFile } from '@plumb/bench'
import { CORPUS, GROUND_TRUTH, LANGS, type Lang } from '@plumb/corpus'
import { evaluate, indexGeneral, toGateItems } from '@plumb/gate'
import { useState } from 'react'
import prior from '../../../results/prior-work.json'
import { HTML_LANG, LANGUAGE } from '../lib/format.ts'
import { changed, generalFile, provider, runtime, store } from '../lib/runtime.ts'
import { accuracy, arm, effectsOf, inLang, OTHER, published, range, recordSource } from '../lib/stats.ts'
import { Figure, Group, Ident, Pair, Share, Tag, Time } from '../ui/figure.tsx'
import { Alert, type Problem } from '../ui/problem.tsx'
import { Head, Panel } from './shell.tsx'

const HELD = GROUND_TRUTH.filter((i) => i.split !== 'train')
const ABSENT = new Set(HELD.filter((i) => i.split === 'withheld').map((i) => i.id))
const PER_REQUEST = generalFile.batchSize
const civic = arm('general-civic')!, control = arm('general-afrimmlu'), bare = arm('small-civic'), fed = arm('small-context'), single = arm('general-single')
const alone = (arm('reader-civic')?.file.items ?? []).filter((r) => (r as typeof r & { sure: boolean }).sure)

/** AfriMMLU covers every language here except Pidgin. */
const CONTROL_LANGS = LANGS.filter((l) => l !== 'pcm')
const asked = LANGS.filter((l) => control && inLang(control.file.items, l).length > 0)

const EFFECTS: { key: Effect; name: string; means: string }[] = [
  { key: 'knowledge-failure', name: 'Knowledge failure', means: 'Wrong in English and in every other language. Translation cannot fix it.' },
  { key: 'language-failure', name: 'Language failure', means: 'Right in English, wrong in at least one other language.' },
  { key: 'mixed', name: 'Mixed', means: 'Wrong in English, right in another language.' },
  { key: 'known', name: 'Known', means: 'Right in every language.' },
]

export function Baseline() {
  const { adapted, general, src } = published
  const { items, counts } = effectsOf(civic.file.items)
  const own = adapted.filter((r) => r.route === 'adapted'), same = general.filter((_, i) => adapted[i]!.route === 'adapted')
  const unknown = adapted.filter((r) => ABSENT.has(r.itemId)), held = unknown.filter((r) => r.route === 'general')
  return (
    <>
      <Head title="Baseline">How often Plumb answers, how often it is right when it does, and how often it withholds. All questions here were kept away from adaptation.</Head>
      <div className="pairs enter" style={{ '--i': 1 }}>
        <Share title="Plumb answers" part={own.length} src={src}>From a checked statement, with its source.</Share>
        <Share title="Right when it answers" part={own.filter((r) => r.correct).length} src={{ ...src, n: own.length }} range={range(own)}>The general model alone is right <Figure v={accuracy(same)} as="percent" /> of the time on the same questions.</Share>
        <Share title="Plumb withholds" part={adapted.length - own.length} src={src}>It passes the question on and marks the reply unverified. Where the answer was never in its statements, it withheld <Figure v={held.length} as="count" /> of <Figure v={unknown.length} as="count" />.</Share>
      </div>

      <Panel i={2} title="Every question counted" about="Here a withheld question is scored on the general model’s reply, so withholding earns nothing by itself.">
        <div className="pairs">
          <Pair title="Right answers in English" as="percent" value={accuracy(inLang(adapted, 'en'))} base={accuracy(inLang(general, 'en'))} than="for the general model alone" src={{ ...src, n: inLang(adapted, 'en').length }} range={range(inLang(adapted, 'en'))} />
          <Pair title="Right answers in the other four languages" as="percent" value={accuracy(inLang(adapted, ...OTHER))} base={accuracy(inLang(general, ...OTHER))} than="for the general model alone" src={{ ...src, n: inLang(adapted, ...OTHER).length }} range={range(inLang(adapted, ...OTHER))} />
          {fed && bare && <Pair title="A small open model, given our statements" as="percent" value={accuracy(fed.file.items)} base={accuracy(bare.file.items)} than="for the same model without them" src={fed.src} range={range(fed.file.items)} />}
        </div>
      </Panel>

      <Panel i={2} title="Is it the knowledge or the language?" about="Each question was asked in English and in four other languages, so every failure can be told apart question by question. Several questions shared each request, so the ones that matter most were asked again one at a time.">
        <Group src={civic.src}>
          <div className="split-bar" role="img" aria-label="Share of questions by kind of failure">
            {EFFECTS.map((e) => <span key={e.key} className={`grow effect-${e.key}`} style={{ flexGrow: counts[e.key] }} />)}
          </div>
          <dl className="effects">{EFFECTS.map((e) => (
            <div key={e.key}><dt><span className={`swatch effect-${e.key}`} />{e.name}</dt><dd><Figure v={counts[e.key]} as="count" className="figure" /> <span className="data">of <Figure v={items.length} as="count" /></span></dd><dd className="muted">{e.means}</dd></div>
          ))}</dl>
        </Group>
        {single && (
          <Group src={single.src} className="control">
            <h3>Asked one question at a time</h3>
            <p>On the questions Plumb answers alone, the general model is right <Figure v={accuracy(single.file.items)} as="percent" /> of the time when nothing else shares the request. Plumb is right <Figure v={accuracy(alone)} as="percent" />. Only these questions can change what the gate decides.</p>
          </Group>
        )}
        {control && (
          <Group src={control.src} className="control">
            <h3>The same model on general school questions</h3>
            <p>Right answers: {asked.map((l, i) => <span key={l}>{i ? ', ' : ''}<Figure v={accuracy(inLang(control.file.items, l))} as="percent" /> in {LANGUAGE[l]}</span>)}. Asked in <Figure v={asked.length} as="count" /> of the <Figure v={CONTROL_LANGS.length} as="count" /> languages this dataset shares with Plumb. The questions are multiple choice, so guessing alone scores a quarter.</p>
          </Group>
        )}
      </Panel>

      <Panel i={3} title="Right answers by language">
        <Group src={src}>
          <div className="legend"><span><span className="swatch series-baseline" />General model alone</span><span><span className="swatch series-adapted" />Plumb</span></div>
          <div className="bars">{LANGS.map((l) => (
            <div className="bar-row" key={l}><h3>{LANGUAGE[l]}</h3>
              <div className="bar"><span className="grow series-baseline" style={{ width: `${accuracy(inLang(general, l)) * 100}%` }} /><Figure v={accuracy(inLang(general, l))} as="percent" /></div>
              <div className="bar"><span className="grow second series-adapted" style={{ width: `${accuracy(inLang(adapted, l)) * 100}%` }} /><Figure v={accuracy(inLang(adapted, l))} as="percent" /></div>
            </div>
          ))}</div>
        </Group>
      </Panel>

      <Live />

      <Panel i={5} title="Every question" about="What the general model got right, in each language.">
        <Table items={items} />
      </Panel>
      <Panel i={6} title="Earlier work this rests on" about="Published by others. These are not our measurements.">
        <div data-figure-group="" className="prior">
          <Tag kind="unverified" />
          {prior.works.map((w) => <p key={w.url} data-quoted=""><a href={w.url} target="_blank" rel="noreferrer">{w.title}</a> {w.says}</p>)}
        </div>
      </Panel>
    </>
  )
}

function Table({ items }: { items: ReturnType<typeof effectsOf>['items'] }) {
  const name = Object.fromEntries(EFFECTS.map((e) => [e.key, e.name]))
  return (
    <div className="scroll tall" tabIndex={0} role="region" aria-label="Every question">
      <table><thead><tr><th scope="col">Question</th><th scope="col">Kind</th>{LANGS.map((l) => <th key={l} scope="col">{LANGUAGE[l]}</th>)}</tr></thead>
        <tbody>{items.map((i) => (
          <tr key={i.itemId}><td data-quoted="">{HELD.find((g) => g.id === i.itemId)?.question.en}</td><td>{name[i.effect]}</td>
            {LANGS.map((l) => <td key={l} className={i.wrongIn.includes(l) ? 'wrong' : 'right'}>{i.wrongIn.includes(l) ? 'Wrong' : 'Right'}</td>)}</tr>
        ))}</tbody></table>
    </div>
  )
}

interface LiveBody { result: ResultFile; plumb: number }
/** A small live run against the general model, on held-out questions not yet asked from this browser. */
function Live() {
  const [lang, setLang] = useState<Lang>('en')
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<Problem | null>(null)
  const done = store.list<LiveBody>('measurement')
  const last = done.at(-1)

  async function measure() {
    setBusy(true); setProblem(null)
    try {
      const turn = done.filter((d) => d.body.result.items[0]?.lang === lang).length
      const order = sample(HELD, HELD.length, generalFile.seed)
      const chosen = Array.from({ length: PER_REQUEST }, (_, k) => order[(turn * PER_REQUEST + k) % order.length]!)
      const result = await runBench({
        provider, guard: runtime.guard, batchSize: PER_REQUEST, system: BATCH_SYSTEM, sleep: async () => { throw new Error('The outside service did not answer.') },
        tasks: chosen.map((i) => ({ itemId: i.id, lang, prompt: i.question[lang], grade: (a) => grade(a, i.key, lang) })),
        meta: { runId: `live-${crypto.randomUUID().slice(0, 8)}`, arm: 'general-civic', title: 'Live sample', seed: generalFile.seed, dataset: { id: 'plumb-civic', version: CORPUS.version, split: 'heldout+withheld' } },
      })
      if (!result.sampleSize) throw new Error(result.stopReason ?? 'No reply')
      const mine = evaluate(runtime.contender(runtime.servingId()), toGateItems(chosen), indexGeneral(result)).filter((r) => r.lang === lang)
      await store.append<LiveBody>('measurement', { result, plumb: accuracy(mine) })
      changed()
    } catch { setProblem({ code: 'GENERAL_UNREACHABLE', message: 'The general model did not answer.', nextAction: 'It takes one request at a time on a free tier. Wait a minute, then measure again.' }) }
    setBusy(false)
  }
  return (
    <Panel i={4} title="Measure it now" busy={busy} about="Asks the general model a few held-out questions from this browser and grades the replies in front of you. It runs on a free tier, one request a minute.">
      <div className="controls">
        <label className="field">Language<select className="input" value={lang} onChange={(e) => setLang(e.target.value as Lang)}>{LANGS.map((l) => <option key={l} value={l}>{LANGUAGE[l]}</option>)}</select></label>
        <button type="button" className="button primary" disabled={busy} onClick={() => void measure()}>{busy ? 'Measuring' : 'Measure baseline'}</button>
      </div>
      {problem && <Alert problem={problem} />}
      {last ? (
        <>
          <Pair title={`Plumb on these questions, in ${LANGUAGE[last.body.result.items[0]!.lang]}`} as="percent" value={last.body.plumb} base={accuracy(last.body.result.items)} than="for the general model, just now" src={recordSource(last, last.body.result.sampleSize)} />
          <ul className="replies">{last.body.result.items.map((r) => (
            <li key={r.itemId}><p data-quoted="" lang={HTML_LANG[r.lang]}>{HELD.find((g) => g.id === r.itemId)?.question[r.lang]}</p><p className="muted" data-quoted="" lang={HTML_LANG[r.lang]}>{r.answer || 'No answer'}</p><p className={r.correct ? 'right' : 'wrong'}>{r.correct ? 'Right' : 'Wrong'}</p></li>
          ))}</ul>
          <p className="muted">Answered by <Ident>{last.body.result.model.reported}</Ident>, <Time at={last.at} />.</p>
        </>
      ) : <p className="muted">Nothing measured from this browser yet.</p>}
    </Panel>
  )
}
