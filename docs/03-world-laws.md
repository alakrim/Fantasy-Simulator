# 03: World Laws: a hidden truth in every seed

> **Status:** rewritten for the core (Dec 2026). The framework is built (`src/sim/laws.ts`, `src/sim/knowledge.ts`); the law library is a project's. The core ships two placeholder laws (`src/rules/example-laws.ts`) and a demo (`npm run laws`). Numbers below are from `npm run laws -- "Crimson Winter" 200`.

## 0. The idea in one paragraph

Some truths of a world are hidden, and differ from seed to seed. Nobody is handed them. People believe what they were taught, what they noticed over the years, and what their house wrote down. Some are sure and right; some are sure and wrong. A project decides what its hidden truths are and what they do; the core decides how people come to believe things about them.

## 1. Goals

- **A new mystery each seed.** The same question has a different true answer in different worlds.
- **Knowledge from evidence** (§6). No one, not even the most powerful, is told the truth.
- **Beliefs act; truth decides.** A ruleset decides what happens from the truth, and what people do from their beliefs.
- **The player learns as anyone learns** (`00` §2).

## 2. What is fixed and what varies

| Fixed by the code | Chosen by the project | Drawn by the seed |
|---|---|---|
| How evidence is weighed, how sure people feel, how records are kept | The questions (templates), their answers, the folk answer, who notices | Which optional laws a world has, each law's true answer and numbers |

## 3. The law library

A ruleset's `laws` field holds its templates (`LawTemplate` in `src/sim/laws.ts`):

| Field | What it is |
|---|---|
| `id`, `question`, `answers` | The question as people would put it, and the answers one could believe |
| `core` | Every world has it, or only some worlds draw it |
| `window` | For answers on a circle (seasons, hours): how far evidence for one counts for its neighbours |
| `observedFrom` | The least rank that notices the law at work in a year of their own life |
| `roll` | The world's truth, from the seed: the true answer and any numbers the rules read |
| `folk` | What people are taught before they know better (default: an answer drawn at random) |
| `describe` | One line for the developer |

The default ruleset has **no laws**. The example ruleset (`EXAMPLE_RULESET`) has two placeholders: `example.season` (core: "When training goes best", four seasons, folk say spring) and `example.line` (optional: "Which parent a gift comes from"). Nothing reads them; they are there to show the pattern and to test the framework.

## 4. Generation

Each world draws every core template, and between `laws.optional.min` and `laws.optional.max` optional ones (both 0 by default), in library order. Each drawn law gets its truth, its folk answer and its numbers from the seed (`generateLaws`). `describeLaws` prints them for the developer.

## 5. What a ruleset does with a law

- **Decide what happens** from the truth: `lawIn(w.laws, id)?.truth` and its `params`.
- **Let people choose** from their beliefs: `believedAnswer(p, id)` (−1 if they hold none), and how sure they are: `feeling(p.beliefs[id], T)`.
- A house's stated answer is `recordedAnswer(f, id)`.

## 6. Knowledge: who knows what

### 6.1 Knowledge is evidence, and evidence comes from your situation

Each person keeps a **ledger** per law: integer weights over the answers. Evidence adds weight:

| Source | Weight (`laws.json`) | When |
|---|---|---|
| Taught: folk wisdom | `weight.folk` 100 | Everyone grows up on it, right or wrong |
| Taught: a house's or master's answer | `weight.lecture` 150 | Raised in a house with records |
| Records | `absorb.share` 100% of the archive | Inner members read the archive |
| Observed | `weight.observation` 10 a year | From `observedFrom` up, each year of their own life |

A year's observation shows the truth with a chance that grows with rank (`senses.<rank>`: 40% untrained to 90% at the top); otherwise an answer at random (near the truth, on a circle). **Rank sharpens the senses and grants nothing:** it is less noise, never a gate and never certainty.

**How sure.** A person believes the answer their ledger favours. How sure they feel is how far it leads the next answer, against the noise expected from that much evidence: a hunch (1 standard deviation), fairly sure (2), convinced (3). So the more evidence, the surer, whether right or wrong.

**Zeal** discounts evidence against what someone already believes. Zealous houses can stay wrong for a long time.

### 6.2 Records

A house with enough members appoints an **archivist**: the most prudent trained member who is not the leader. From then on, each member's yearly observation also goes into the house's **archive**, weighed by the leader's zeal. Children raised in the house grow up on the archive's answer. A house with no archivist keeps no records, and its children grow up on folk wisdom.

### 6.3 Measured

`npm run laws -- "Crimson Winter" 200`, one core law (`example.season`: truth winter, folk spring):

| After 200 years | People | Right | Convinced | Convinced and wrong |
|---|---|---|---|---|
| Order with records | 163 | 99% | 96% | 0% |
| Family with records | 39 | 82% | 87% | 8% |
| Company | 39 | 67% | 79% | 13% |
| No house | 456 | 50% | 71% | 29% |
| Everyone | 700 | 64% | 78% | 20% |

| By rank | People | Right | Convinced and wrong |
|---|---|---|---|
| Untrained | 185 | 28% | 72% |
| Novice | 48 | 48% | 4% |
| Trained | 188 | 57% | 3% |
| Adept | 212 | 94% | 0% |
| Expert | 67 | 96% | 0% |

Old, large houses with records are right; those outside any house mostly believe what folk say, and are sure of it. (The untrained in this ruleset never notice the law, `observedFrom` 1, so they keep the folk answer.)

### 6.4 No revelation

Nothing in the core reveals a law. The true laws are for the developer: `describeLaws`, the dashboard and the experiment scripts. The voice layer speaks from beliefs (`09`).

## 7. Determinism and speed

Ledgers are integers. Observations draw from `cursor(seed, 'LAW/observe', law, ...key)`, so a draw depends only on its keys (`02` §5). A world with no laws spends nothing on them.

## 8. Decisions and open questions for the owner

- **No library in the core.** The old project's 22 laws were cultivation laws and were removed. A new project writes its own, or has none.
- **Optional laws are off** (`laws.optional.min` and `.max` both 0) until a project has optional templates.
- **Experiments and asking others** (the old design's hypothesis board, experiments, asking or attacking someone for what they know) were not built; they are not in the core.
