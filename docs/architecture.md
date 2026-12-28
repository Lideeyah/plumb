# Architecture

Plumb separates what a model does not know from what it cannot read, fixes the first with checked statements, and lets nothing serve until it has won.

```mermaid
flowchart LR
  P[Person asking] --> S{Serving version sure enough?}
  S -- yes --> A[Checked statement, with its source]
  S -- no --> G[General model, marked unverified]
  A --> W[This is wrong]
  G --> W
  W --> Q[Correction queue]
  Q --> V{Reviewer confirms with a source}
  V -- no --> R[Rejected, kept on record]
  V -- yes --> C[Corpus]
  T[Checked ground truth] --> C
  C --> D[Adapter: open or platform]
  D --> K{Gate: wins on held-out questions?}
  H[Held-out questions] --> K
  V -- check question --> K
  K -- no --> F[Refused, with its margin]
  K -- yes --> S
  S -. too many reports .-> B[Previous version returns]
```

## Packages

| Package | Holds |
| --- | --- |
| `bench` | Providers, spend ceiling, runs, grading, effect classification |
| `corpus` | Ground truth, splits, provenance, the held-out guard |
| `adapt` | The adaptation interface and its two implementations |
| `gate` | Scoring as served, the promotion decision |
| `serve` | Routing, escalation, corrections, rollback, demotion |
| `store` | Append-only records, each chained to the last by hash |
| `app` | The instrument and the question page |

All of it runs unchanged in Node and in a browser. The public site is static: it adapts, gates and serves inside the visitor's browser, with no server and no key to leak.

## One interface, two adapters

`propose(corpus, evalSet) -> Candidate`. A candidate carries its artefact, a description of how it was made, a log, and whether anything fell back.

**The open adapter is the primary path, and it is gradient-free on purpose.** It is a position, not a workaround for missing hardware. Three reasons:

- What fails here is knowledge, and civic knowledge changes. A fee that changes on Monday should be right on Monday. Changing a statement does that. Retraining does not.
- Every answer can be traced to a page. A fact stored in weights has no source to show.
- Adapting after deployment without gradients means it can run where the correction happens, in a browser, in about a second.

It learns five things from the corpus and admitted corrections: how to weigh the matching signals, the words that mark each kind of question, how much context each kind needs, the shape each kind of answer takes, and how sure to be before answering alone. It never touches a language model's weights.

**The platform adapter** is chosen when `ADAPTION_API_KEY` is set and `pnpm adapt` is run. It follows the published reference at docs.adaptionlabs.ai: upload, shape with Adaptive Data, optimise with AutoScientist, download. It takes new phrasings of questions only. It never accepts a generated statement, because generated text must not become ground truth. If any call fails, the open adapter finishes the run and the timeline says why. No key was available during this build, so this path has been tested against the documented contract and not against the live service. The reference does not say how a trained checkpoint is served, so the checkpoint is recorded and the shaped corpus is what serves.

## The gate

The gate replays held-out questions through the candidate and through what is serving, on the same recorded replies. The candidate needs more wins than losses, at no higher cost. Passes and refusals are both stored, with the margin. Nothing is edited later: a rollback is a new record that names the old one and its cause.

If three of the last ten answers are reported wrong, the previous version comes back by itself and the cause is recorded. Reports a reviewer has rejected do not count.

## Routing

The serving version reads the question and gives a calibrated confidence. At or above its learned threshold it answers with a checked statement in the language asked. Below it, the question goes to the general model and the answer is marked unverified, with the closest checked statement beside it. Every request stores its route, tokens, cost, latency, uncertainty and outcome. See [method.md](method.md#the-uncertainty-signal) for the signal and its limits.

## Corrections

A correction changes nothing by arriving. Admission needs a source address, the words a right answer must contain, and the same question asked in different words. The check question goes to the gate and is never shown to adaptation, so a correction is tested on something it has not seen.

## Where records live

The shipped history is `results/records.json`. What a visitor adds is kept in that visitor's browser, chained after the shipped history. Corrections made on one device are not seen on another. Sharing them would need a small server implementing `Backend`, which has two methods.
