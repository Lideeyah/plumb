# Plumb

**A self-correcting answer loop for Nigerian public services. It knows when to withhold an answer, learns from confirmed corrections, and lets a new version serve only after it wins on questions it has never been shown.**

- Ask a question: https://lideeyah.github.io/plumb/
- The instrument: https://lideeyah.github.io/plumb/instrument/
- Source: https://github.com/Lideeyah/plumb

## The loop

1. **Answer.** Plumb matches a question, in English, Pidgin, Yoruba, Igbo or Hausa, to a statement checked against an official page.
2. **Confidence gate.** It compares how sure it is with a threshold it learned.
3. **Withheld answer.** Below the threshold it does not give its own answer. It asks a general model, marks the reply UNVERIFIED, and shows the closest checked statement beside it only when the match is above a measured floor.
4. **Correction and review.** Someone reports the answer. A reviewer confirms the fix with a source and asks the question another way, and that wording joins the gate's questions.
5. **Re-adaptation.** Admitting the correction starts a run. The adapter rebuilds itself from the checked statements plus the correction.
6. **Promotion gate.** Old and new versions face the same held-out questions. The new one must win more than it loses, at no higher cost, or it is refused with its margin on record.
7. **Changed answer.** The next person to ask gets the new one.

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

**The review is the single authorisation point, and it is deliberate.** It is what stops the system learning from anyone who feels like editing it. A report alone teaches Plumb nothing. Once a reviewer admits a correction, no further approval is asked for: the run starts, the gate decides, and the answer changes or the version is refused. 

On the public site the loop runs in the browser that holds the records, so it runs while a page is open. A run that was cut off starts again when a page is next opened. The Adapt page also has a button that starts a run by hand.

The adapter was frozen in commit `839ec27` before it was scored on any held-out question, and has not changed since.

## Design

Seven small packages: `serve` runs the loop, `adapt` learns, `gate` decides, `corpus` holds the checked facts, `store` is the memory, `bench` measures, and `app` is the two pages. Every step leaves a record chained to the last by hash, and what is serving is worked out from those records. Adaptation uses no gradients, so a changed fee can be right the same day, every answer has a source to show, and the whole loop runs in a browser. [Architecture](https://github.com/Lideeyah/plumb/blob/main/docs/architecture.md)

## Integrations

- **General model**: any service that speaks the OpenAI chat format. Live today with Nemotron 3.5 Lightning 30B on a free public tier.
- **Adaption platform**: a second adapter covers upload, Adaptive Data, AutoScientist and download. It is built to the published reference and tested against a stand-in server, and `ADAPTION_API_KEY` switches it on. The shipped version was made by the open adapter.
- **Official pages**: `pnpm sources` fetches every cited page and checks that each fact is still there.

## Errors and edge cases

- **The outside model fails or runs out of free replies**: the page says so and offers the form to supply the answer.
- **The same request is sent twice**: one record, one call.
- **The spending ceiling is reached**: the call is refused before it is made.
- **The Adaption platform fails**: the open adapter finishes the run and the timeline says why.
- **Held-out questions leak into the corpus**: the run stops.
- **A new version is no better**: it is refused, and nothing changes for people asking.
- **A promoted version turns out badly**: the previous one comes back.

## Scale

**Corrections are stored per browser, because the site is static.** For a shared service the architecture takes any `Backend` instead, an interface with two methods, and the store is chosen in one place: [`app/src/lib/runtime.ts`, line 29](https://github.com/Lideeyah/plumb/blob/main/app/src/lib/runtime.ts#L29). A test runs the loop on a shared SQLite file, where one runtime's correction changes the answer another gives. Running it as a shared service adds the runtime on a server, one writer at a time, and reviewer accounts. The [full list](https://github.com/Lideeyah/plumb/blob/main/docs/architecture.md#scale) is in the repository.

## Evidence that the loop works

43 held-out questions, each asked in five languages.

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

The general model is Nemotron 3.5 Lightning, a 30B open-weight model. [Data, grading and sample](https://github.com/Lideeyah/plumb/blob/main/docs/method.md)

### The trade-off we measured: a stricter threshold

At the threshold that serves, Plumb answered 18 of the 55 askings whose answer is nowhere in its corpus, every one of them wrongly. So we measured a stricter one.

**The rule.** Take the lowest confidence step at which no more than 1 in 20 training askings still get an answer once their own statement has been taken out. It reads training questions only, and it gives 0.75. It was fixed before its held-out run, and that run was made once. **It was not written blind**: held-out results, including matches by confidence, had already been seen. So the figures show what 0.75 does. They are not an independent test of the rule.

<!-- results:tradeoff -->
|  | 0.71875, serving | 0.75, tried |
| --- | --- | --- |
| Answered wrongly, of the 55 askings whose answer is nowhere in the corpus | 32.7% (18 of 55) | 10.9% (6 of 55) |
| Answers from a checked statement | 22.8% (49 of 215) | 9.3% (20 of 215) |
| Right when it answers | 57.1% (28 of 49) | 70.0% (14 of 20) |
| Right, every question counted | 21.4% (46 of 215) | 15.8% (34 of 215) |
| **Candidate corrections that passed the gate** | **6 of 11** | **0 of 11** |
<!-- /results -->

Each candidate correction supplies the answer to one of the eleven questions the corpus cannot answer, on its own.

**At 0.75 the gate refused all eleven candidate corrections.** Seven rebuilt versions were no better than the one serving, and four were worse. That demonstrates two things plainly. The gate is capable of refusing. And it refused everything once the configuration stopped making sense: at that threshold no rebuilt version won more questions than it lost. A loop that accepts no correction learns nothing, so 0.71875 kept serving.

No threshold between the two was tried. Picking one by what it does to the held-out numbers would turn the test into the training data. [The full account](https://github.com/Lideeyah/plumb/blob/main/docs/method.md#a-stricter-threshold-measured)

### Why the general model fails

Each question is classed on its own, which is what tells Plumb that facts are what to fix:

<!-- results:effect -->
| Kind of failure | Questions | Meaning |
| --- | --- | --- |
| Knowledge | 31 of 43 | Wrong in English and in every other language |
| Language | 7 of 43 | Right in English, wrong in at least one other language |
| Mixed | 5 of 43 | Wrong in English, right in another language |
| Known | 0 of 43 | Right in all five languages |

Control on school questions, AfriMMLU, multiple choice, chance is 25%: English 60.0% (12 of 20). Asked in 1 of the 4 languages this dataset shares with Plumb.
<!-- /results -->

## Five minutes

1. **Ask something checked.** Open the first address, choose a language and tap an example. The answer names the official page and the day it was checked.
2. **Ask something it does not know.** Try "I cannot afford a lawyer. What number reaches the Legal Aid Council?" It goes to an outside service, and comes back marked UNVERIFIED. Nothing checked is close enough to be about it, so nothing else is shown. The free outside service can take a minute. If it does not answer, the page says so, and "I know the answer" opens the same correction form.
3. **Correct it.** Tap "This is wrong". Enter `The Legal Aid Council can be called on +234 7031915990.` and the source `https://legalaidcouncil.gov.ng`. Send it and follow the link to the queue.
4. **Review it.** Choose Review. A right answer must contain `7031915990`. Ask it another way: "Which phone number do I call for the Legal Aid Council?" Admit it. The run starts by itself.
5. **See the gate.** Open Adapt. The gate card shows the wins, the losses and the margin. Ask the first question again: the answer has changed.
6. **See a refusal.** Start a run by hand, with nothing new to learn. The gate refuses it and says why. Then roll back, and look at the timeline.
7. **Look at the evidence.** Baseline has every question and the split between knowledge and language. Serve has the live split, the cost by language and the token premium.

Everything you add stays in your browser.

## Run it and test it

Needs Node 22.18 or later and pnpm. No account and no key.

```bash
pnpm install && pnpm start
```

Then open http://localhost:4173.

- `pnpm test` runs the unit tests, including the whole loop and the shared store.
- `pnpm verify` runs all twenty checks, including the loop in a real browser and a build from a clean clone. It needs `npx playwright install chromium` once.
- The [last full run](https://github.com/Lideeyah/plumb/blob/main/docs/verification-run.txt) is in the repository.

## What is different here

- **It withholds.** Being unsure has its own route and its own label.
- **A correction has to be confirmed against a source, and the new version has to win at the gate**, before an answer changes.
- **A refusal is as visible as a win**, with the margin it lost by.
- **Missing knowledge and missing language are told apart question by question**, by asking each one in five languages.

## Third-party components

The libraries, models, services, datasets and fonts this project uses.

| Part | Used for | Licence |
| --- | --- | --- |
| [React](https://react.dev) and React DOM | Both pages | MIT |
| [Vite](https://vite.dev) and its React plugin | Building | MIT |
| [TypeScript](https://www.typescriptlang.org) | Types | Apache 2.0 |
| [Playwright](https://playwright.dev) | Browser checks | Apache 2.0 |
| [axe-core for Playwright](https://github.com/dequelabs/axe-core-npm) | Accessibility checks | MPL 2.0 |
| [PostCSS](https://postcss.org) | Reading the built CSS in checks | MIT |
| [js-tiktoken](https://github.com/dqbd/tiktoken) | Counting tokens | MIT |
| [Hugging Face Tokenizers](https://github.com/huggingface/tokenizers.js) | Counting tokens | Apache 2.0 |
| Hanken Grotesk, IBM Plex Mono, Noto Sans | Type | SIL Open Font License, in `app/src/fonts` |
| Nemotron 3.5 Lightning 30B, by NVIDIA, through [Pollinations](https://pollinations.ai) | The general model, live and measured | Used as a public service |
| Gemma 3 1B, by Google, run with [llama.cpp](https://github.com/ggml-org/llama.cpp) | The small model, measured only. Its tokeniser is used too | Gemma terms |
| [AfriMMLU](https://huggingface.co/datasets/masakhane/afrimmlu) | School-question control | Apache 2.0 |
| [Belebele](https://huggingface.co/datasets/facebook/belebele) | Token counts | CC BY-SA 4.0 |
| [MAFAND-MT](https://huggingface.co/datasets/masakhane/mafand) | Token counts for Pidgin | CC BY-NC 4.0 |

No dataset is copied into this repository. The facts come from official Nigerian pages, and each one names its page.
