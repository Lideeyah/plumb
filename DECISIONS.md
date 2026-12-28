# Decisions

The ones that mattered, and why.

## Findings that changed the plan

- **One claim in the brief misread its source, so it is not used.** It compared two models by figures that the NaijaFacts paper (arXiv 2611.06504) reports as variation, not accuracy. The paper is also dated November, not December. The claims that did check out are quoted, and marked as other people's work.
- **The general model is Nemotron 3.5 Lightning, 30B, on a keyless tier.** It needs no account, so anyone can repeat the measurement. Every page calls it "the general model". Environment variables swap it.
- **The published token premium is per word.** Measured per word, our figures agree with it. For the same content, which is what a person pays for, the premium is higher. Both are shown.

## The loop

- **A person confirms every correction, and that is the only approval in the loop.** It is what stops the system learning from anyone who feels like editing it. Admitting a correction starts the run, and the gate decides promotion.
- **One net win is enough to pass.** The win can come from any question in the sample. After a correction, the reviewer's reworded question joins the sample and counts as one question among the rest.

## Measurement

- **Held-out means the question, and for eleven items the answer too.** With answers present, the test is finding the right one. With answers absent, the test is knowing to pass it on.
- **The reader was frozen in a commit before any held-out question was scored.** It was not tuned afterwards, so the results are its first attempt.
- **A stricter threshold was measured and not adopted.** At 0.75 Plumb gives fewer wrong answers where it has no statement, but the gate refused all eleven candidate corrections, so the loop would stop learning. No value in between was tried, because that would mean choosing by held-out results. [docs/method.md](docs/method.md#a-stricter-threshold-measured) has both sets of figures.
- **Mechanical grading.** A judge model would add cost and its own errors in these languages.
- **Five questions to a request, with the deciding ones asked again singly.** The free tier allows a hundred replies a day. The askings that decide the gate were put again one at a time, and both results are reported.
- **Refusal margin of one net win.** The sign test is shown beside every decision.

## Spend

The ceiling is five US dollars, counted at list price so the stop works even when calls are free. A call is refused before it is made if its worst case would pass the ceiling.

<!-- results:spend -->
List price across every recorded run: $0.0038. Billed: $0.00.
<!-- /results -->

## Hosting

- **GitHub Pages, static.** The Vercel team available for this build is suspended for usage, and other hosts needed new accounts. A static site also means no key can leak and nothing can run out overnight.
- **Records stay in the visitor's browser.** The interface says so. The store is one interface with two methods, and [docs/architecture.md](docs/architecture.md#scale) shows where it is swapped and what a shared service adds.
- **Outside answers come straight from the free tier to the browser**, one a minute and a hundred a day per address. When it does not answer, the page says so and offers the form to supply the answer.

## Interface

- **MEASURED on an answer** means it was checked against a named official page. STALE means official pages disagree. UNVERIFIED means it came from outside. ESTIMATED marks the closest statement when nothing matched well enough to answer with.
- **A distant match is not shown.** The closest statement appears only at a confidence of one half or more, the point where, on the training questions, it stops being more often about something else. [docs/method.md](docs/method.md#when-the-closest-statement-is-shown) has the measurement.
- **"How sure" is a sentence, not a percentage.** Held-out testing showed the confidence is too high on unanswerable questions, so showing it to the public would mislead.
- **Interface text on the question page is English.** Unreviewed machine translation of instructions could mislead people. The examples, questions and answers are in all five languages.
- **Dark on the question page follows the device**, because that page may carry no extra controls. The instrument has a switch and starts light.

## Where the design system needed a call

- **Hanken Grotesk has no naira sign, no Hausa hooked letters and no precomposed ṣ.** The ṣ is composed from its own s and dot. The rest come from a nine-character subset of Noto Sans registered under the same family name, so nothing falls through to a system font.
- **Timestamps use `--ink-muted`, not `--ink-faint`.** The faint ink is 3.4:1 on white, below the accessibility check this build must pass. `--state-watch` on `--state-watch-bg` misses for the same reason, so those labels use `--ink` with a watch-coloured border.
- **Dark values the document leaves open** were derived by holding hue: raised surfaces lighter than the ground, status colours lightened, and dark text on the primary button, because white on `#8C7BD6` is too faint.

## Platform adapter

Built to the published reference and tested against a stand-in server that follows it. `ADAPTION_API_KEY` switches it on.
