# plumb

Plumb answers questions about Nigerian public services, and corrects itself under test. When it is sure, it answers from a checked official statement. When it is not, it withholds its answer and marks what an outside model says as unverified. A correction that a reviewer confirms goes back into the adapter, and the new version serves only if it wins on questions it has never been shown.

- **Ask a question**: https://lideeyah.github.io/plumb/
- **The instrument**: https://lideeyah.github.io/plumb/instrument/

It is for two people. One needs to know what a NIN correction costs, in English, Pidgin, Yoruba, Igbo or Hausa. The other has to decide whether an adapted model deserves to answer them.

## Run it

Needs Node 22.18 or later and pnpm. No account, no key, no accelerator.

```bash
pnpm install && pnpm start
```

Then open http://localhost:4173.

## The loop

1. **Answer** from a checked statement, with its source.
2. **Confidence gate**: is it sure enough?
3. **Withhold** if not, ask a general model, and mark the reply unverified.
4. **Correct and review**: someone reports it, and a reviewer confirms the fix against its source.
5. **Re-adapt** from the checked statements plus the correction.
6. **Promotion gate**: win on held-out questions, or be refused with the margin on record.
7. **Changed answer.**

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

On the public site the loop runs in the browser that holds the records, so it runs while a page is open. A run that was cut off starts again when a page is next opened. `pnpm adapt` and a button on the Adapt page start a run by hand.

The adapter was frozen in a commit before it was scored on any held-out question. [docs/architecture.md](docs/architecture.md) walks through it, with the code for each step.

**Corrections are stored per browser, because the public site is static.** The store is one interface, and [docs/architecture.md](docs/architecture.md#scale) shows the line where a shared one goes in.

## What was measured

43 held-out questions in five languages. Every table is generated from the files in `results/`.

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

The corpus holds 52 checked statements. [docs/method.md](docs/method.md) covers the data, the grading and the sample.

**Why the general model fails:**

<!-- results:effect -->
| Kind of failure | Questions | Meaning |
| --- | --- | --- |
| Knowledge | 31 of 43 | Wrong in English and in every other language |
| Language | 7 of 43 | Right in English, wrong in at least one other language |
| Mixed | 5 of 43 | Wrong in English, right in another language |
| Known | 0 of 43 | Right in all five languages |

Control on school questions, AfriMMLU, multiple choice, chance is 25%: English 60.0% (12 of 20). Asked in 1 of the 4 languages this dataset shares with Plumb.
<!-- /results -->

**What each language pays in tokens:**

<!-- results:premium -->
| Language | Tokeniser | Same content | Per word | Published, per word | Corpus | Passages |
| --- | --- | --- | --- | --- | --- | --- |
| Yoruba | o200k_base | 2.17× | 1.88× | 1.85× | Belebele passages | 488 |
| Igbo | o200k_base | 1.65× | 1.46× | 1.42× | Belebele passages | 488 |
| Hausa | o200k_base | 1.55× | 1.35× | 1.35× | Belebele passages | 488 |
| Pidgin | o200k_base | 1.13× | 1.03× | 1.03× | MAFAND-MT en-pcm test | 1564 |
| Yoruba | gemma-3 | 2.40× | 2.07× | not reported | Belebele passages | 488 |
| Igbo | gemma-3 | 2.14× | 1.90× | not reported | Belebele passages | 488 |
| Hausa | gemma-3 | 1.73× | 1.50× | not reported | Belebele passages | 488 |
| Pidgin | gemma-3 | 1.13× | 1.03× | not reported | MAFAND-MT en-pcm test | 1564 |
<!-- /results -->

The general model is Nemotron 3.5 Lightning, a 30B open-weight model.

## Earlier work

Published findings this project builds on.

- NaijaFacts ([arXiv 2611.06504](https://arxiv.org/abs/2611.06504)): 49 to 50% accuracy on US and UK facts against 20% on Nigerian facts, asked in English. Adapting to Nigerian languages does not supply Nigerian knowledge.
- The African Language Tax ([arXiv 2606.24460](https://arxiv.org/abs/2606.24460)): every African language measured costs more tokens than English on every tokeniser. Yoruba 1.85 to 2.55 times, Hausa 1.35 to 1.74.

## Commands

| Command | Does |
| --- | --- |
| `pnpm start` | Builds and serves both surfaces |
| `pnpm verify` | Runs the twenty checks. Needs `npx playwright install chromium` once |
| `pnpm test` | Unit tests |
| `pnpm sources` | Fetches every source page again and checks each answer is still there |
| `pnpm data` | Downloads the public datasets |
| `pnpm bench <arm>` | Runs one measurement, for example `general-civic` |
| `pnpm threshold-trial` | Repeats the trial of a stricter threshold, one correction at a time |
| `pnpm token-tax` | Measures the token premium |
| `pnpm record` | Rebuilds the shipped history from the newest baseline |
| `pnpm adapt` | Adds a run. Uses the Adaption platform if `ADAPTION_API_KEY` is set |
| `pnpm report` | Rewrites the tables in these documents |
| `pnpm run deploy` | Publishes the build to GitHub Pages |

To measure a different model, set `PLUMB_GENERAL_URL`, `PLUMB_GENERAL_KEY` and `PLUMB_GENERAL_MODEL`, with `PLUMB_GENERAL_IN` and `PLUMB_GENERAL_OUT` for its price per million tokens. The five-dollar ceiling still applies.

## Read next

- [docs/architecture.md](docs/architecture.md): the loop, the design, integrations, failures and scale
- [docs/method.md](docs/method.md): what is measured, on what data, and how it is graded
- [DECISIONS.md](DECISIONS.md): what was decided and why
- [docs/verification-run.txt](docs/verification-run.txt): the last full verification run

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
