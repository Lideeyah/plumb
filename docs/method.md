# Method

What Plumb measures, on what data, with what sample sizes, and where the numbers are weak. Every table here is written by `pnpm report` from the files in `results/`. Each result file has a line in `results/run-log.jsonl` with its hash.

## What is measured

**Two effects, kept apart.** Every factual question is asked in English and in Pidgin, Yoruba, Igbo and Hausa. Each question is then classified on its own:

- **Knowledge failure**: wrong in English and in every other language. Translating the question cannot help.
- **Language failure**: right in English, wrong in at least one other language.
- **Mixed**: wrong in English, right in some other language. At this accuracy, some of these are luck.
- **Known**: right in all five.

<!-- results:effect -->
| Kind of failure | Questions | Meaning |
| --- | --- | --- |
| Knowledge | 31 of 43 | Wrong in English and in every other language |
| Language | 7 of 43 | Right in English, wrong in at least one other language |
| Mixed | 5 of 43 | Wrong in English, right in another language |
| Known | 0 of 43 | Right in all five languages |

Control on school questions, AfriMMLU, multiple choice, chance is 25%: English 60.0% (12 of 20). Asked in 1 of the 4 languages this dataset shares with Plumb.
<!-- /results -->

The control and the civic questions are not scored alike. The control is multiple choice, so guessing scores a quarter. The civic questions are open. Read the control as a sign that the model can answer school questions, not as a like-for-like score.

**What Plumb does with a question.** It answers from a checked statement when it is sure, and withholds when it is not. These are the figures to read first.

<!-- results:rates -->
| On 215 held-out askings | Plumb |
| --- | --- |
| Answers from a checked statement | 22.8% (49 of 215) |
| Right when it answers | 57.1% (28 of 49) |
| Withholds, and passes the question on | 77.2% (166 of 215) |

- On the 49 askings Plumb answers alone, the general model was right 6.1% (3 of 49), asked 5 to a request, and 0.0% (0 of 49) asked one at a time.
- Of the 55 askings whose answer is nowhere in the corpus, it passed on 37 and answered 18 wrongly.
<!-- /results -->

**Held-out accuracy, as served.** Every question counted. A contender is scored the way it would serve. Plumb answers what it is sure of, and everything else gets the general model's recorded reply. The general model alone gets the same recorded replies.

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

**Token premium.** Tokens for the same content in each language, divided by tokens for the English. The published figures are per word, so both forms are given.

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

## When the closest statement is shown

When Plumb passes a question on, it can show the closest checked statement as a lead, marked ESTIMATED. It does so only when the match is above a floor on confidence.

The floor comes from the training questions. Each is matched twice, once with its own statement in the index and once with that statement taken out, so that whatever comes closest is about something else. Confidence is the share of those matches that were right at a given strength, smoothed so that it only rises. The floor is one half: below it, the closest statement is more often about something else than about the question, and nothing is shown. The held-out questions were then used to check the floor, not to choose it.

<!-- results:leads -->
Plumb passes on 166 of the held-out askings. Below the floor of 0.5, the closest statement is about the question in 53 of 162. At or above it, 2 of 4.
<!-- /results -->

The floor is strict. It also hides some statements that would have helped, because a distant match cannot be told apart from a useful one.

## Data

**Civic ground truth.** 63 questions about Nigerian public procedure, written for this project. Each has an answer, an official source page, a phrase that page contained, and the date it was checked. `pnpm sources` fetches every page again and fails an item whose phrase or key has gone. On 28 December 2026 all 63 were confirmed on 30 live pages.

| Split | Items | What adaptation sees |
| --- | --- | --- |
| Train | 20 | The statement and its question |
| Held out | 32 | The statement, never the question |
| Withheld | 11 | Nothing. The right behaviour is to pass the question on |

The held-out set is the last two rows: 43 questions in five languages, 215 askings. `assertNoHeldOut` refuses to adapt if any held-out question, or any withheld statement, is in the corpus. The verification suite plants a leak to prove it.

Three items carry a conflict, because two official pages publish different fees. They are marked `stale`, and the note travels with the answer.

**Public datasets.** AfriMMLU (`masakhane/afrimmlu`, test split) for the control. Belebele (`facebook/belebele`) and MAFAND-MT English to Pidgin (test split) for the token premium. Exact revisions, row counts and hashes are in `results/datasets.json`. FLORES+ is gated and was not obtained. Pidgin is missing from AfriMMLU and Belebele, so the control has no Pidgin row and Pidgin's premium comes from a different corpus.

## Models

- **The general model** is Nemotron 3.5 Lightning, a 30B open-weight model behind a keyless public tier. **It is not a frontier model.** No frontier model could be reached without an account or a payment, so no claim about one is made. Any OpenAI-compatible service can be measured instead by setting `PLUMB_GENERAL_URL`, `PLUMB_GENERAL_KEY` and `PLUMB_GENERAL_MODEL`, then running `pnpm bench general-civic` and `pnpm record`.
- **The small model** is Gemma 3 1B, 4-bit, run locally with llama.cpp. It is evidence that the knowledge is what was missing. It is not what the live site serves.

Questions went to the general model five to a request, because the tier allows a hundred replies a day. Many replies in Yoruba, Igbo and Hausa repeated the question, trailed off or came back empty, which raised the question of whether batching was to blame. So the askings that can move the gate were put again, one to a request (`pnpm bench general-single`). The replies were more fluent in English and Pidgin, no more accurate, and broke down in the same way in the other three. The result is in the main list above. The askings Plumb passes on were not repeated singly, so their batched score may still be a little low, for both sides alike. Tokens, cost and latency are divided evenly across a request.

<!-- results:runs -->
| Run | Model | Sample | Batch | Status | Finished | List price |
| --- | --- | --- | --- | --- | --- | --- |
| 20261228T0914-general-civic | accounts/fireworks/models/nemotron-lightning-3p5-30b-a3b | 215 | 5 | complete | 2026-12-28 09:51 UTC | $0.00205 |
| 20261228T0920-reader-civic | reader-78be983b | 215 | 1 | complete | 2026-12-28 09:20 UTC | $0.00000 |
| 20261228T0920-small-civic | gemma-3-1b-it-Q4_K_M.gguf | 215 | 1 | complete | 2026-12-28 09:26 UTC | $0.00000 |
| 20261228T0926-small-context | gemma-3-1b-it-Q4_K_M.gguf | 215 | 1 | complete | 2026-12-28 09:30 UTC | $0.00000 |
| 20261228T0951-general-afrimmlu | openai-fast | 0 | 5 | stopped | 2026-12-28 09:51 UTC | $0.00000 |
| 20261228T0956-general-single | accounts/fireworks/models/nemotron-lightning-3p5-30b-a3b | 49 | 1 | complete | 2026-12-28 10:37 UTC | $0.00167 |
| 20261228T1038-general-afrimmlu | accounts/fireworks/models/nemotron-lightning-3p5-30b-a3b | 20 | 5 | stopped | 2026-12-28 10:41 UTC | $0.00011 |
<!-- /results -->

## Grading

Grading is mechanical. There is no judge model. Each item has a key, such as `num:2000` or `text:zambezi crescent`, that works in every language because it tests the figure, number or name that makes an answer right. Number words are read in each language. A right figure taken from the wrong statement counts as wrong.

## The uncertainty signal

Plumb escalates on **calibrated confidence from retrieval over the checked statements**.

1. The signal is the score of the best match plus its lead over the second.
2. Each training question is scored twice: once with its own statement in the index, and once with that statement removed. The second case is what an unanswerable question looks like.
3. A monotone fit turns the signal into a confidence.
4. The threshold is the point that does best on training questions when a wrong confident answer costs twice what a missed one does.

### A stricter threshold, measured

The threshold in step 4 is 0.71875. With it, Plumb answered 18 of the 55 held-out askings whose answer is nowhere in the corpus, every one of them wrongly. A stricter rule was written to cut that, and what it does was measured.

**The rule.** The threshold is the lowest confidence step, never below the adapter's own, at which no more than 1 in 20 training askings still get an answer once their own statement has been taken out. Any such answer is wrong, because nothing left in the index is about the question. On the training questions:

<!-- results:steps -->
| Confidence step | Still answered with the statement taken out | Right with the statement present |
| --- | --- | --- |
| 0.71875, serving | 17 of 100 | 67 of 100 |
| 0.72222 | 9 of 100 | 45 of 100 |
| 0.75, what the rule gives | 5 of 100 | 33 of 100 |
| 0.81818 | 1 of 100 | 19 of 100 |
| 0.92308 | 0 of 100 | 11 of 100 |
<!-- /results -->

**How it was chosen, and what had been seen.** Held-out questions were not used to choose it. The rule and its 1 in 20 limit were fixed before the held-out run, the code is handed only an artefact, which carries training questions, and the held-out run was made once. The rule was not written blind. The published evaluation is what showed the problem, and the check of the closest-statement floor had already tabulated held-out matches by confidence. So the figures below show what 0.75 does. They are not an independent test of the rule.

<!-- results:tradeoff -->
|  | 0.71875, serving | 0.75, tried |
| --- | --- | --- |
| Answered wrongly, of the 55 askings whose answer is nowhere in the corpus | 32.7% (18 of 55) | 10.9% (6 of 55) |
| Answers from a checked statement | 22.8% (49 of 215) | 9.3% (20 of 215) |
| Right when it answers | 57.1% (28 of 49) | 70.0% (14 of 20) |
| Right, every question counted | 21.4% (46 of 215) | 15.8% (34 of 215) |
| **Candidate corrections that passed the gate** | **6 of 11** | **0 of 11** |
<!-- /results -->

A candidate correction supplies the answer to one of the eleven withheld questions. Each is made on its own store, starting from a version built at that threshold. The question is asked in English and the check question is its Pidgin wording. `pnpm threshold-trial` repeats it.

**What it buys.** Fewer wrong answers where there is no statement, and a higher share right among the answers given.

**What it costs.** Plumb answers fewer than half as many questions, and is right less often when every question is counted.

**At 0.75 the gate refused all eleven candidate corrections.** Seven rebuilt versions were no better than the one serving, and four were worse. That demonstrates two things plainly. The gate is capable of refusing. And it refused everything once the configuration stopped making sense: at that threshold no rebuilt version won more questions than it lost. A loop that accepts no correction learns nothing, so 0.71875 kept serving.

The threshold that serves was left where the adapter put it, and that was decided with both results in view. No threshold between the two was tried. Choosing one by what it does to the held-out questions would make them training questions.

Agreement across samples was not used, because it would multiply cost and the reader is deterministic. A fixed threshold was not used, because nothing would justify its value.

## The gate

A candidate must win at least one more question than it loses against what is serving, on the same questions and the same recorded replies, at no higher cost per question. The two-sided sign test is shown with every decision.

After a correction is admitted, its reviewer's differently worded check question joins the gate. If the correction teaches the answer to a held-out question, that question is retired, because it can no longer measure anything.

## Limits

- **The sample is small.** 43 questions. The same question in five languages is not five independent questions, so the sign test and the ranges make the evidence look stronger than it is.
- **The questions were written by the same project that built the reader.** They were written before the reader and in different words from the statements, but they are not an outside benchmark.
- **The translations are machine renderings.** No native speaker has reviewed the Pidgin, Yoruba, Igbo or Hausa. Part of any language effect may be translation error.
- **Being sure is not being right.** The confidence was calibrated on 20 training topics and is too high on questions the corpus cannot answer. The main table gives the measured rate. This is why the question page tells people to read the statement and check that it fits.
- **Some answers expire.** Election dates and exam deadlines are facts of this season. A model with no access to the web cannot know them, and the checked statements will go stale too.
- **The reader was frozen before it met a held-out question.** That is visible in the commit order. It has not been tuned since.
- **Cost is list price**, taken from a metered gateway's entry for the same model on 28 December 2026. Nothing was billed.
- **Latency** on a shared free tier says more about the queue than the model.
