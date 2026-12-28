import { LANGS } from '@plumb/corpus'
import type { RequestBody } from '@plumb/serve'
import { HTML_LANG, LANGUAGE, path } from '../lib/format.ts'
import { generalFile, runtime, store } from '../lib/runtime.ts'
import { heldOut, inLang, recordSource, serving, tax, taxSource } from '../lib/stats.ts'
import { Figure, Group, Ident, Pair, Tag, Time, type Source } from '../ui/figure.tsx'
import { Head, Panel } from './shell.tsx'

const mean = (v: number[]) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0)
const PRIMARY = tax.rows[0]!.tokeniser

function Meter({ alone, src }: { alone: number; src: Source }) {
  return (
    <Group src={src}>
      <div className="meter" role="img" aria-label="Share answered alone against share passed on"><span className="series-adapted" style={{ width: `${alone * 100}%` }} /><span className="series-escalation" style={{ width: `${(1 - alone) * 100}%` }} /></div>
      <div className="legend"><span><span className="swatch series-adapted" />Answered alone <Figure v={alone} as="percent" /></span><span><span className="swatch series-escalation" />Escalated <Figure v={1 - alone} as="percent" /></span></div>
    </Group>
  )
}

export function Serve() {
  const now = serving()
  const { adapted, general } = heldOut()
  const requests = store.list<RequestBody>('request')
  const traffic = runtime.traffic(), health = runtime.health()
  const last = requests.at(-1)
  const live = last ? recordSource(last, traffic.total) : null
  const cost = (rows: typeof general) => mean(rows.map((r) => r.costUsd)), tokens = (rows: typeof general) => mean(rows.map((r) => r.tokens))
  return (
    <>
      <Head title="Serve" action={<a className="button" href={path('')}>Ask a question</a>}>Plumb answers first. When it is not sure enough, the question goes to the general model.</Head>
      <div className="pairs enter" style={{ '--i': 1 }}>
        <Pair title="Cost per thousand questions" as="perThousand" value={cost(adapted)} base={now ? cost(general) : null} than="for the general model alone" src={now?.src ?? null} />
        <Pair title="Tokens per question" as="tokens" value={tokens(adapted)} base={now ? tokens(general) : null} than="for the general model alone" src={now?.src ?? null} />
      </div>
      <Panel i={2} title="Who answers">
        <div className="meters">
          <div><h3>Questions asked in this browser</h3>{live ? <Meter alone={1 - traffic.escalated / traffic.total} src={live} /> : <p className="muted">None yet. <a href={path('')}>Ask one</a> and it appears here.</p>}</div>
          <div><h3>Held-out questions</h3>{now ? <Meter alone={now.gate.body.candidate.handledAlone} src={now.src} /> : <p className="muted">The general model answers everything until a candidate is promoted.</p>}</div>
        </div>
      </Panel>
      <Panel i={3} title="Cost by language" about={<>Cost is the list price of the general model’s tokens. Nothing was billed, because it ran on a free tier. The adapted route uses no model tokens for what it answers alone.</>}>
        <Group src={now?.src ?? { id: 'results/runs/' + generalFile.runId + '.json', n: generalFile.sampleSize, at: generalFile.finishedAt, kind: 'measured' }}>
          <div className="scroll" tabIndex={0} role="region" aria-label="Cost by language">
            <table className="ledger"><thead><tr><th scope="col">Language</th><th scope="col">Tokens, general alone</th><th scope="col">Tokens, with Plumb</th><th scope="col">Per thousand, general alone</th><th scope="col">Per thousand, with Plumb</th></tr></thead>
              <tbody>{LANGS.map((l) => { const a = inLang(adapted, l), g = inLang(general, l); return (
                <tr key={l}><th scope="row">{LANGUAGE[l]}</th><td><Figure v={tokens(g)} as="tokens" /></td><td><Figure v={tokens(a)} as="tokens" /></td><td><Figure v={cost(g)} as="perThousand" /></td><td><Figure v={cost(a)} as="perThousand" /></td></tr>) })}</tbody></table>
          </div>
        </Group>
      </Panel>
      <Panel i={4} title="The token premium" about="Tokens needed to say the same thing, compared with English. This is what a speaker pays before any model is right or wrong.">
        <div data-figure-group="">
          <div className="scroll" tabIndex={0} role="region" aria-label="Token premium">
            <table className="ledger"><thead><tr><th scope="col">Language</th><th scope="col">Tokeniser</th><th scope="col">Same content</th><th scope="col">Per word</th><th scope="col">Published, per word</th><th scope="col">Measured on</th><th scope="col">Passages</th></tr></thead>
              <tbody>{tax.rows.map((r) => { const src = taxSource(r.pairs); return (
                <tr key={r.tokeniser + r.lang}><th scope="row">{LANGUAGE[r.lang as keyof typeof LANGUAGE]}</th><td><Ident>{r.tokeniser}</Ident></td><td><Figure src={src} v={r.multiplier} as="times" /></td><td><Figure src={src} v={r.perWordMultiplier} as="times" /></td>
                  <td>{r.published === null ? 'Not reported' : <><Figure src={{ ...src, kind: 'unverified' }} v={r.published} as="times" /> <Tag kind="unverified" /></>}</td><td data-quoted="">{r.corpus}</td><td><Figure src={src} v={r.pairs} as="count" /></td></tr>) })}</tbody></table>
          </div>
          <p className="basis"><Tag kind="measured" /><span className="muted"><Ident>token-tax</Ident></span><Time at={tax.measuredAt} className="muted" /><span className="muted">Published figures are for <Ident>{PRIMARY}</Ident>, from <a href="https://arxiv.org/abs/2606.24460" target="_blank" rel="noreferrer">The African Language Tax</a>.</span></p>
        </div>
      </Panel>
      <Panel i={5} title="Answer health" about="If enough recent answers are reported wrong, the version before comes back by itself.">
        {live && now ? <Group src={{ ...live, n: health.answers }}><p><Figure v={health.reported} as="count" /> of the last <Figure v={health.answers} as="count" /> answers reported wrong. The version steps down at <Figure v={health.reports} as="count" />.</p></Group> : <p className="muted">No answers to watch yet.</p>}
      </Panel>
      <Panel i={6} title="Every request" about="Kept in this browser only.">
        {live ? (
          <Group src={live}>
            <div className="scroll tall" tabIndex={0} role="region" aria-label="Every request">
              <table><thead><tr><th scope="col">When</th><th scope="col">Question</th><th scope="col">Language</th><th scope="col">Route</th><th scope="col">Uncertainty</th><th scope="col">Tokens</th><th scope="col">List cost</th><th scope="col">Time</th><th scope="col">Outcome</th></tr></thead>
                <tbody>{requests.toReversed().map((r) => (
                  <tr key={r.id}><td><Time at={r.at} /></td><td data-quoted="" lang={HTML_LANG[r.body.lang]}>{r.body.question}</td><td>{LANGUAGE[r.body.lang]}</td><td>{r.body.route === 'adapted' ? 'Plumb' : 'General'}</td>
                    <td><Figure v={r.body.uncertainty} as="percent" /></td><td><Figure v={r.body.tokensIn + r.body.tokensOut} as="tokens" /></td><td><Figure v={r.body.costUsd} as="usd" /></td><td><Figure v={r.body.latencyMs} as="ms" /></td><td className={r.body.outcome === 'answered' ? 'right' : 'wrong'}>{r.body.outcome === 'answered' ? 'Answered' : 'Failed'}</td></tr>
                ))}</tbody></table>
            </div>
          </Group>
        ) : <p className="muted">No requests yet.</p>}
      </Panel>
    </>
  )
}
