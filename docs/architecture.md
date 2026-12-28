# Architecture

Plumb is a loop. It answers, notices when it is not sure enough to answer, withholds, takes a correction, adapts, tests the result against questions it has never been shown, and answers differently. This page follows the loop, then the parts, the handling of failures, scale, and the measurements.

```mermaid
flowchart LR
  P[Person asking] --> S{Serving version sure enough?}
  S -- yes --> A[Checked statement, with its source]
  S -- no --> G[Own answer withheld. General model asked, reply marked unverified]
  A --> W[This is wrong]
  G --> W
  W --> V{Reviewer confirms with a source}
  V -- no --> R[Rejected, kept on record]
  V -- yes --> C[Corpus]
  C -- admission starts a run --> D[Adapter]
  D --> K{Gate: wins on held-out questions?}
  H[Held-out questions] --> K
  V -- check question --> K
  K -- no --> F[Refused, with its margin]
  K -- yes --> S
  W -. too many reports .-> B[Previous version returns]
```

## The loop

1. **Answer.** The serving version matches the question to a checked statement and works out how sure it is. No language model is called for this step. [`Runtime.ask`](../packages/serve/src/runtime.ts)
2. **Confidence gate.** The confidence is calibrated, and the threshold was learned from training questions (0.71875 in the shipped version). [`Reader.read`](../packages/adapt/src/reader.ts)
3. **Withheld answer.** Below the threshold Plumb does not give its own answer. The question goes to a general model, the reply is marked UNVERIFIED, and the closest checked statement is shown beside it as a lead when the match is above a measured floor.
4. **Correction and review.** Someone reports the answer as wrong. That alone changes nothing. A reviewer admits it only with a source address, the words a right answer must contain, and the same question asked another way. [`Runtime.admit`](../packages/serve/src/runtime.ts)
5. **Re-adaptation.** The admission starts a run by itself. [`Runtime.adaptPending`](../packages/serve/src/runtime.ts) The adapter rebuilds from the checked statements plus admitted corrections. It relearns its matching weights, cue words, calibration and threshold. [`openAdapter`](../packages/adapt/src/open.ts)
6. **Promotion gate.** The new version and the serving one answer the same held-out questions, with the same recorded general-model replies. The new one must win more than it loses, at no higher cost. The reviewer's reworded question is in the test, and adaptation is never shown it. [`decide`](../packages/gate/src/index.ts)
7. **Changed answer.** If it wins, it serves the next question. If it loses, nothing changes, and the refusal is stored with its margin.

One pass, from check 11 of the [last verification run](verification-run.txt), driven through both pages in a real browser. The outside reply is a recorded one, replayed:

| | |
| --- | --- |
| Question | I cannot afford a lawyer. What number reaches the Legal Aid Council? |
| Before, from outside, unverified | 0800-LEGAL-AID (0800-5342524) |
| Correction admitted, which started a run | Gate: passed |
| After, from a checked statement | The Legal Aid Council can be called on +234 7031915990. |

### What runs by itself, and what sets it off

| Step | Runs with nobody present | What sets it off |
| --- | --- | --- |
| 1. Answer | Yes | A question arrives |
| 2. Confidence gate | Yes | Every question, before anything is shown |
| 3. Withheld answer | Yes | Confidence below the learned threshold |
| 4. Correction and review | **No** | A person reports an answer, and a reviewer confirms the fix against its source |
| 5. Re-adaptation | Yes | The reviewer admits the correction |
| 6. Promotion gate | Yes | The new version is built |
| 7. Changed answer | Yes | The new version wins. If it loses, nothing changes |
| Stepping back | Yes | 3 of the last 10 answers are reported wrong |

**The review is the single authorisation point, and it is deliberate.** It is what stops the system learning from anyone who feels like editing it. A report alone teaches Plumb nothing. Once a reviewer admits a correction, no further approval is asked for: the run starts, the gate decides, and the answer changes or the version is refused. This is advice about fees, deadlines and identity papers, so everything the loop learns has a source that someone checked.

**How the trigger works.** An admitted correction that no run has included yet is pending. Pending is worked out from the records, like everything else, so nothing has to be remembered. The page starts a run on admission. On the public site the loop runs in the browser that holds the records, so it runs while a page is open. A run that was cut off starts again when a page is next opened. One run goes at a time, whichever tab starts it, and a correction admitted during a run gets a run of its own. A refused version is not retried by itself. Each run records what started it. [`job.ts`](../app/src/lib/job.ts)

**By hand.** Someone may also start a run from the button on the Adapt page or with `pnpm adapt`, and may roll back early. The gate decides either way.

### What the loop guarantees

- An answer given as checked is a statement with a named official page and the date it was checked.
- An outside reply is always marked unverified.
- What a correction says is served only after a reviewer confirms it and the new version wins at the gate.
- Adaptation never reads a held-out question. The run stops if one is found.
- Every promotion, refusal and rollback is on record, with its margin or its cause.

### The adapter was frozen before it met a held-out question

The adapter and the gate were committed, after the ground truth, in [`839ec27`](https://github.com/Lideeyah/plumb/commit/839ec27) on 28 December 2026 at 09:19 UTC. The first run that scored the adapter on held-out questions started at 09:20. None of the three has changed since, which anyone can check:

```bash
git diff --stat 839ec27 HEAD -- packages/adapt packages/gate packages/corpus/src
```

It prints nothing. The general model's own baseline run, which does not involve the adapter, began at 09:14. What is frozen is how the adapter learns. What it has learned is rebuilt on every run, which is the point of the loop.

`assertNoHeldOut` runs before the adapter reads anything, and stops the run if a held-out question or a withheld answer is in its corpus. When a correction teaches the answer to a held-out question, that question is retired from the gate.

## Design

| Package | Holds |
| --- | --- |
| `serve` | The loop: routing, withholding, corrections, rollback, demotion |
| `adapt` | The adaptation interface and its two implementations |
| `gate` | Scoring as served, the promotion decision |
| `corpus` | Ground truth, splits, provenance, the held-out guard |
| `store` | The loop's memory: append-only records, each chained to the last by hash |
| `bench` | Model providers, spend ceiling, runs, grading, effect classification |
| `app` | The question page and the instrument |

The packages run unchanged in Node and in a browser. On the public site the whole loop runs inside the visitor's browser, with no server and no key to leak.

**State.** Every step leaves a record: request, correction, decision on a correction, adaptation run, gate decision, change of serving version, retired question, measurement. What is serving now is worked out from those records, so a reload loses nothing. Nothing is edited: a rollback is a new record that names the old one and its cause. A changed history fails `verifyChain`.

**The open adapter learns without gradients, on purpose.** Three reasons:

- Civic knowledge changes. A fee that changes on Monday should be right on Monday. Changing a statement does that. Retraining does not.
- Every answer can be traced to a page. A fact stored in weights has no source to show.
- It can run where the correction happens, in a browser.

**Guardrails.** Generated text never becomes ground truth. Outside replies are always labelled. The question page tells people to leave out names and ID numbers. The question page puts trust into a sentence, and the instrument shows the figures.

## Integrations

| Connected to | How | State |
| --- | --- | --- |
| A general model | Any service that speaks the OpenAI chat format, through one `Provider` interface. [`providers.ts`](../packages/bench/src/providers.ts) | Live. Nemotron 3.5 Lightning 30B, on a free public tier that needs no key. Changed with three environment variables |
| Adaption platform | Upload, Adaptive Data, AutoScientist, download, behind the same `Adapter` interface as the open one. [`platform.ts`](../packages/adapt/src/platform.ts) | Built to the published reference and tested against a stand-in server. Switched on by `ADAPTION_API_KEY`. The shipped version was made by the open adapter |
| Official Nigerian pages | `pnpm sources` fetches every cited page and checks that each fact is still on it. [`check-sources.ts`](../scripts/check-sources.ts) | Run on 28 December 2026: 63 of 63 confirmed on 30 pages |
| A small local model | llama.cpp, through the same `Provider` interface | Used for measurement only |

The platform adapter is chosen when `ADAPTION_API_KEY` is set and `pnpm adapt` is run. It takes new phrasings of questions only, never a generated statement. The reference does not say how a trained checkpoint is served, so the checkpoint is recorded and the shaped corpus is what serves.

## When things go wrong

Every refusal a person can meet carries a code, a sentence, and what to do next. [`errors.ts`](../packages/serve/src/errors.ts)

| What happens | What Plumb does |
| --- | --- |
| The general model is unreachable, slow, over its limit, or replies with nothing | Gives up after 120 seconds, stores a failed request with `GENERAL_UNREACHABLE`, says so, and offers the form to supply the answer |
| Questions arrive faster than the free tier allows | The browser waits its turn, 46 seconds apart |
| The same request is sent twice | The second returns the first record. No second call, no second charge |
| Spending would pass five US dollars at list price | The call is refused before it is made. Checked answers keep working |
| The Adaption platform fails at any step | The open adapter finishes the run, and the timeline says why |
| Held-out material reaches the adapter | The run stops with `HELD_OUT_LEAK` |
| A new version is no better, worse, or costs more | It is refused, and the reason and margin are kept |
| A version that passed turns out badly | Three wrong reports in its last ten answers bring the previous version back. Reports a reviewer rejected do not count |
| A correction has no source, no key words, or repeats the question | It is not admitted, and the form says what is missing |
| The browser is out of storage | Says so. Nothing already stored is changed |
| The page closes during a run | The correction is still pending, so the run starts again when a page is next opened |
| A measurement run is cut off | What was measured is kept, and the file is marked `stopped` with the reason |

`verifyChain` runs in `pnpm adapt` and in the verification suite.

## Scale

**Corrections are stored per browser.** The public site is static, so each visitor has their own store, and a correction changes answers on the device it was made on.

**For a shared service the architecture takes any `Backend` instead**, an interface with two methods, `load` and `save`:

| Where | What is there |
| --- | --- |
| [`packages/store/src/index.ts`](../packages/store/src/index.ts#L20) | `interface Backend`, the contract |
| [`app/src/lib/runtime.ts`](../app/src/lib/runtime.ts#L29) | **The swap point.** `const backend = new LocalBackend(...)` decides where records are kept. The listener at the end of the file, which notices other tabs, belongs to the browser store and goes with it |
| [`app/src/lib/backend.ts`](../app/src/lib/backend.ts) | `LocalBackend`, what the site uses today |
| [`scripts/adapt.ts`](../scripts/adapt.ts#L21) | The same runtime in Node on a different backend, writing `results/records.json` |
| [`packages/serve/test/serve.test.ts`](../packages/serve/test/serve.test.ts#L81) | `SqliteBackend`, a shared database file. In the test, one runtime's correction changes the answer another runtime gives |

The public site uses `LocalBackend`. The SQLite backend lives in the test. A shared service adds:

- **The runtime on a server.** Both pages call it in-process today. They would call it over HTTP.
- **One writer at a time.** `Store` puts writes in order within one process. With several servers, the database refuses a record whose predecessor is not the latest one, as the test's backend does.
- **An asynchronous `Backend` for a hosted database.** The two methods are synchronous, which suits SQLite. For Postgres over a network, `load` and `save` return promises and their callers wait.
- **Reviewer accounts.** On the public site each visitor reviews for their own browser. A shared store records who may admit a correction.
- **Indexed reads.** Each lookup loads the whole history, which suits one person's records. A busy service looks records up by kind and id.

A question Plumb answers alone needs no model call, so its cost does not grow with traffic, and the site itself is static files.

## The evidence

43 held-out questions in five languages, 215 askings. [method.md](method.md) has every table, the data and the grading.

<!-- results:rates -->
| On 215 held-out askings | Plumb |
| --- | --- |
| Answers from a checked statement | 22.8% (49 of 215) |
| Right when it answers | 57.1% (28 of 49) |
| Withholds, and passes the question on | 77.2% (166 of 215) |

- On the 49 askings Plumb answers alone, the general model was right 6.1% (3 of 49), asked 5 to a request, and 0.0% (0 of 49) asked one at a time.
- Of the 55 askings whose answer is nowhere in the corpus, it passed on 37 and answered 18 wrongly.
<!-- /results -->

**Every question counted.** Here a withheld question is scored on the general model's reply, so withholding earns nothing by itself.

<!-- results:main -->
| Held-out questions | General model alone | Plumb | Likely range for Plumb |
| --- | --- | --- | --- |
| English | 16.3% (7 of 43) | 25.6% (11 of 43) | 14.9% to 40.2% |
| Pidgin | 25.6% (11 of 43) | 30.2% (13 of 43) | 18.6% to 45.1% |
| Yoruba | 7.0% (3 of 43) | 27.9% (12 of 43) | 16.7% to 42.7% |
| Igbo | 0.0% (0 of 43) | 11.6% (5 of 43) | 5.1% to 24.5% |
| Hausa | 0.0% (0 of 43) | 11.6% (5 of 43) | 5.1% to 24.5% |
| The four besides English | 8.1% (14 of 172) | 20.3% (35 of 172) | 15.0% to 27.0% |
| All five | 9.8% (21 of 215) | 21.4% (46 of 215) | 16.4% to 27.4% |

- Gate: 27 questions won, 2 lost, net 25 against 1 needed. Verdict: passed.
- Cost per thousand questions at list price: $0.0066 against $0.0095. Tokens per question: 64 against 90.
- A small open model (gemma-3-1b-it-Q4_K_M) was right 2.3% (5 of 215) closed book, and 27.0% (58 of 215) when handed the statements Plumb chose.
<!-- /results -->

A version built by the loop beats the general model alone on the same questions, at lower cost. After a correction, the reviewer's reworded question joins the sample and counts as one question among the rest. The new version must again win more than it loses across the whole sample.

## Run it and test it

Needs Node 22.18 or later and pnpm. No account and no key.

```bash
pnpm install && pnpm start
```

Then open http://localhost:4173. To see the loop close without a browser:

```bash
node --test packages/serve/test/serve.test.ts
```

`pnpm test` runs every unit test. `pnpm verify` runs all twenty checks, including the loop in a real browser and a build from a clean clone. It needs `npx playwright install chromium` once.
