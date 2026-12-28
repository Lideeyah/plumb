# Plumb

**An adaptation runtime that tells missing knowledge from missing language, fixes the knowledge with checked facts, and promotes the fix only when it wins on questions it has never seen.**

- Ask a question: https://lideeyah.github.io/plumb/
- The instrument: https://lideeyah.github.io/plumb/instrument/

## Measured results

<!-- results:main -->
| Held-out questions | General model alone | Plumb | Likely range for Plumb |
| --- | --- | --- | --- |
| English | 16.3% (7 of 43) | 25.6% (11 of 43) | 14.9% to 40.2% |
| Pidgin | 25.6% (11 of 43) | 30.2% (13 of 43) | 18.6% to 45.1% |
| Yoruba | 7.0% (3 of 43) | 27.9% (12 of 43) | 16.7% to 42.7% |
| Igbo | 0.0% (0 of 43) | 11.6% (5 of 43) | 5.1% to 24.5% |
| Hausa | 0.0% (0 of 43) | 11.6% (5 of 43) | 5.1% to 24.5% |
| All five | 9.8% (21 of 215) | 21.4% (46 of 215) | 16.4% to 27.4% |

- Gate: 27 questions won, 2 lost, net 25 against 1 needed. Verdict: passed.
- Cost per thousand questions at list price: $0.0066 against $0.0095. Tokens per question: 64 against 90.
- Plumb answered 22.8% of held-out questions alone and passed on the rest.
- When it answered alone it was right 57.1% (28 of 49). Of the 55 askings whose answer is nowhere in the corpus, it should have passed on all, and wrongly answered 18.
- **Does batching explain it?** The general model was asked 5 questions to a request, which can hurt a model. Only the 49 askings Plumb answers alone can move the gate, since both sides get the same reply on the rest. There Plumb was right 57.1% (28 of 49) and the general model 6.1% (3 of 49). Asked again one at a time, the general model was right 0.0% (0 of 49). It would need 28 right to overturn the result.
- A small open model (gemma-3-1b-it-Q4_K_M) was right 2.3% (5 of 215) closed book, and 27.0% (58 of 215) when handed the statements Plumb chose.
<!-- /results -->

<!-- results:effect -->
| Kind of failure | Questions | Meaning |
| --- | --- | --- |
| Knowledge | 31 of 43 | Wrong in English and in every other language |
| Language | 7 of 43 | Right in English, wrong in at least one other language |
| Mixed | 5 of 43 | Wrong in English, right in another language |
| Known | 0 of 43 | Right in all five languages |

Control, AfriMMLU, multiple choice, chance is 25%: English 60.0% (12 of 20). The free quota ended before the other languages were asked. Pidgin is not in the dataset.
<!-- /results -->

The general model is a 30B open-weight model on a free tier, not a frontier model. The sample is 43 questions in five languages. Limits are in [docs/method.md](docs/method.md).

## Five minutes

1. **Ask something checked.** Open the first address, choose a language and tap an example. The answer names the official page and the day it was checked.
2. **Ask something it does not know.** Try "I cannot afford a lawyer. What number reaches the Legal Aid Council?" It goes to an outside service, comes back marked UNVERIFIED, and the closest checked statement sits beside it. The free outside service can take a minute. If it does not answer, the page says so, and "I know the answer" opens the same correction form.
3. **Correct it.** Tap "This is wrong". Enter `The Legal Aid Council can be called on +234 7031915990.` and the source `https://legalaidcouncil.gov.ng`. Send it and follow the link to the queue.
4. **Review it.** Choose Review. A right answer must contain `7031915990`. Ask it another way: "Which phone number do I call for the Legal Aid Council?" Admit it.
5. **Adapt.** Open Adapt and run. The gate card shows the wins, the losses and the margin. Ask the first question again: the answer has changed.
6. **See a refusal.** Run adaptation again with nothing new. The gate refuses it and says why. Then roll back, and look at the timeline.
7. **Look at the evidence.** Baseline has every question and the split between knowledge and language. Serve has the live split, the cost by language and the token premium.

Everything you add stays in your browser.

## Run it

```bash
pnpm install && pnpm start
```

Then open http://localhost:4173. `pnpm verify` runs all twenty checks, and [docs/verification-run.txt](docs/verification-run.txt) is the last full run.

## What is different here

- **The two failures are separated question by question**, not inferred from averages.
- **A refusal is as visible as a win**, with the margin it lost by.
- **A correction has to be proved, then tested on wording it has not seen**, before it changes an answer.
- **It adapts without gradients, where the correction happens.** The whole loop runs in a browser, with no server and no key.
