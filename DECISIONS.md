# Decisions

The ones that mattered, and why.

## Findings that changed the plan

- **One claim in the brief misread its source, so it is not used.** It compared two models by figures that the NaijaFacts paper (arXiv 2611.06504) reports as variation, not accuracy. The paper is also dated November, not December. The claims that did check out are quoted, and marked as other people's work.
- **The general model is not a frontier model.** No frontier model could be reached without an account or payment. The baseline is Nemotron 3.5 Lightning, 30B, on a keyless tier, and every page calls it "the general model". One environment variable swaps it.
- **The published token premium is per word.** Measured per word, our figures agree with it. For the same content, which is what a person pays for, the premium is higher. Both are shown.

## The loop

- **A person confirms every correction.** A loop that learned from unchecked reports could be taught anything by anyone. The cost is that it does not close without a reviewer.
- **One net win is enough to pass.** After a correction, the reviewer's reworded question can supply that win. The gate then shows that the fix works and breaks nothing in the sample, and no more than that.

## Measurement

- **Held-out means the question, and for eleven items the answer too.** With answers present, the test is finding the right one. With answers absent, the test is knowing to pass it on.
- **The reader was frozen in a commit before any held-out question was scored.** Its weaknesses there, mainly being too sure about questions it has no answer for, are reported and not tuned away.
- **Mechanical grading.** A judge model would add cost and its own errors in these languages.
- **Five questions to a request, and what that costs.** The free tier allows a hundred replies a day. Reading the raw replies raised a doubt: batching might be hurting the general model and flattering Plumb. The askings that decide the gate were put again one at a time. The result did not move in the general model's favour, and it is reported beside the main figures.
- **Refusal margin of one net win.** The sample is too small to demand significance. The sign test is shown so a reader can judge.

## Spend

The ceiling is five US dollars, counted at list price so the stop works even when calls are free. A call is refused before it is made if its worst case would pass the ceiling.

<!-- results:spend -->
List price across every recorded run: $0.0038. Billed: $0.00.
<!-- /results -->

## Hosting

- **GitHub Pages, static.** The Vercel team available for this build is suspended for usage, and other hosts needed new accounts. A static site also means no key can leak and nothing can run out overnight.
- **Records stay in the visitor's browser.** Two visitors do not see each other's corrections. The interface says so. The store is one interface with two methods, and [docs/architecture.md](docs/architecture.md#scale) shows where it is swapped and what sharing still needs.
- **Outside answers come straight from the free tier to the browser**, one a minute and a hundred a day per address. When it does not answer, the page says so and shows the closest checked statement.

## Interface

- **MEASURED on an answer** means it was checked against a named official page. STALE means official pages disagree. UNVERIFIED means it came from outside. ESTIMATED marks the closest statement when nothing matched well.
- **"How sure" is a sentence, not a percentage.** Held-out testing showed the confidence is too high on unanswerable questions, so showing it to the public would mislead.
- **Interface text on the question page is English.** Unreviewed machine translation of instructions could mislead people. The examples, questions and answers are in all five languages.
- **Dark on the question page follows the device**, because that page may carry no extra controls. The instrument has a switch and starts light.

## Where the design system needed a call

- **Hanken Grotesk has no naira sign, no Hausa hooked letters and no precomposed ṣ.** The ṣ is composed from its own s and dot. The rest come from a nine-character subset of Noto Sans registered under the same family name, so nothing falls through to a system font.
- **Timestamps use `--ink-muted`, not `--ink-faint`.** The faint ink is 3.4:1 on white, below the accessibility check this build must pass. `--state-watch` on `--state-watch-bg` misses for the same reason, so those labels use `--ink` with a watch-coloured border.
- **Dark values the document leaves open** were derived by holding hue: raised surfaces lighter than the ground, status colours lightened, and dark text on the primary button, because white on `#8C7BD6` is too faint.

## Platform adapter

Built from the published reference and tested against a stand-in that follows it. No key was available, so it has not run against the live service.
