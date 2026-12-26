# 17: Building a Project on the Core

> **Status:** written with the strip-down (Dec 2026). Describes the seam as built in `src/sim/rules.ts`. The default ruleset (`src/rules/skill.ts`) and the example laws (`src/rules/example-laws.ts`) are placeholders, meant to be replaced.

This repository is a **simulation core with no setting**. It simulates people, households, factions, land, wealth, beliefs, news, journeys, bonds and conflict. It does not say what makes someone strong, what the world's hidden truths are, or what anything is called in a story. A project brings those.

## 1. What the core gives you

| Part | Where | What it does |
|---|---|---|
| People | `src/sim/people.ts`, `life.ts`, `temper.ts`, `wants.ts`, `bonds.ts`, `masters.ts` | Birth, marriage, death; temperament that life moves; wants and fears; acquaintances, friends, rivals, masters and disciples |
| Households and factions | `src/sim/factions.ts`, `lineage.ts`, `standing.ts`, `duties.ts` | Councils that decide from their members' temperaments; succession by blood, heir or election; renown, devotion, plots, coups, schisms |
| Land and wealth | `src/sim/economy.ts`, `reach.ts`, `geo/`, `actions/` | Harvests, minerals, upkeep, the common people; wealth that is conserved and held in escrow while an action runs |
| Conflict | `src/sim/conflict.ts`, `power.ts`, `intel.ts` | Battles, raids, conquest, duels between experts, wounds; councils that act on what they believe of rivals |
| Beliefs | `src/sim/laws.ts`, `knowledge.ts`, `knowing/`, `news/` | Hidden laws learned from evidence; who saw what; how word travels; impressions and marks |
| Withdrawing and travelling | `src/sim/seclusion.ts`, `journeys.ts`, `treasures.ts` | Seclusion for wounds, plateaus, arts or gains; journeys along roads; rare treasures that are sought and fought over |
| The clock | `src/sim/step.ts`, `clock.ts` | A year of `clock.ticksPerYear` ticks (36), work spread over the ticks |
| Voice | `src/voice/`, `src/ai/client.ts` | People answer as themselves; a language model may word it, never decide it |
| Engine | `src/engine/` | Saves (compressed), the same world in a browser, golden hashes |
| Map | `src/map/` | The rendered map, places and streets, drawn from what one house knows |
| Screens | `src/ui/`, `app/`, `android/` | A plain viewer: map, our house, people, houses, chronicle, saves, settings |
| Dashboard | `src/dashboard/` | Tune any number in `data/tuning/*.json` and run the experiments with it |

Everything is deterministic: integer math, `tools/rng.mjs` for randomness, stable order (`docs/02 §5`).

## 2. The seam: a ruleset

A **ruleset** (`Ruleset` in `src/sim/rules.ts`) is the one place a project plugs its own idea of power into the core. The core asks it:

| Member | The question |
|---|---|
| `id` | What is this ruleset called? A world keeps it (`w.rules`), and a save names it. |
| `ranks` | What are the ranks, lowest first? Each has a `key` (for tuning ids) and a `name` (for people to read). |
| `trainedRank` | From which rank does someone count as trained? The trained fight in battles, sit in councils, may be taken in by an order, withdraw into seclusion and travel. |
| `laws` | Which hidden-law templates do worlds under these rules draw from? May be empty (§4). |
| `rollGift`, `childGift` | What inborn gift does someone have, with no known parents or from both parents? 0 is none. |
| `power`, `rankPower` | How strong is this person in a fight? How strong does someone of this rank usually look? |
| `growUp` | What happens at the turn of each year (coming of age and the like)? |
| `personYear` | What does each person do on their own tick? Train, try to rise. |
| `atLimit`, `nearRise`, `yearsToRise`, `mostYearsToRise` | How near is someone to the next rank, as they reckon it? Wants, seclusion and journeys read these. |
| `needsTreasure` | Does this person need a rare treasure to go on? |

A ruleset may keep its own per-person integers in `p.ext` and per-faction integers in `f.ext`. Both are saved and hashed.

### 2.1 Making yours the default

```ts
import { setDefaultRuleset } from './src/sim/rules.ts';
import { MY_RULES } from './src/rules/my-rules.ts';

setDefaultRuleset(MY_RULES); // new worlds are made under it
```

Call it once, where the program starts (the app's `main.ts`, each tool, the test setup). A world remembers its ruleset: stepping or loading it switches to that ruleset, and throws `unknown ruleset "..."` if this build does not know it. Register every ruleset whose saves you want to load with `registerRuleset`.

## 3. The default ruleset: one plain skill

`src/rules/skill.ts` is here so the core runs and its tests mean something. It has seven ranks (Untrained, Novice, Trained, Adept, Expert, Master, Grandmaster; trained from rank 2).

- A gift (0 none, 1–5 deep) is inborn. Gifted parents make gifted children likelier.
- The gifted start training young. Each rank has a few levels. Training fills them, faster for a deeper gift, a quicker hidden mind, a teacher at hand and plenty; slower for ruling, teaching, hard times and the road.
- At the top of a rank, a person may try to rise. The trial's fee is held in escrow, then spent. They try only if what they believe of their chances suits their temper. Failing sets them back, sometimes with a wound.
- From `skill.treasure.minRank` up, each level and each trial needs a rare treasure.

Its numbers are in `data/tuning/skill.json`, read as `skill.*`. All are placeholders.

**Replace it; do not grow it.** A project's flavour belongs in the project's own ruleset, not here.

## 4. Hidden laws

A ruleset brings a library of **law templates** (`LawTemplate` in `src/sim/laws.ts`). Each world draws its own laws from the seed: every core template, plus a few optional ones (`laws.optional.min` to `laws.optional.max`). A law is a question with:

- a **truth** the seed picks (`roll`);
- a **folk answer** people grow up on, right or wrong (`folk`);
- a rank from which people **notice it at work** (`observedFrom`).

People weigh evidence in a **ledger**, and believe what it favours. Evidence comes from upbringing, from years of watching (better from a higher rank), and from a house's records once it has an archivist (`docs/03 §6`).

Your ruleset decides what happens from the truth (`lawIn(w.laws, id).truth`), and lets people decide what to do from their beliefs (`believedAnswer(p, id)`). Nothing in the core reads any particular law.

`src/rules/example-laws.ts` has two placeholder laws and `EXAMPLE_RULESET`, the skill ruleset with them. `npm run laws` runs a world under it and prints who believes what, by house and by rank.

## 5. Numbers

Every balance number lives in `data/tuning/*.json` with a label, a range and a status (`placeholder`, `calibrated` or `tuned`).

| File | Read as | Whose |
|---|---|---|
| `sim.json` | unprefixed | the core |
| `skill.json` | `skill.*` | the default ruleset |
| `laws.json` | `laws.*` | the hidden-laws framework |
| `news.json` | `news.*` | news |
| `voice.json` | `voice.*` | voice |

**Per-rank tables.** Some core values come one per rank, named `<prefix>.<rank key>`: in `sim.json`, `lifespan`, `death`, `birth`, `fertileUntil`, `upkeep`, `work.pay` and `seclusion.chance`; in `laws.json`, `senses`. A ruleset with other rank keys must add a value for each of its keys to these tables (or the read throws: `missing tuning value`).

**Adding your ruleset's file:**

1. Add `data/tuning/<name>.json`, shaped like `skill.json`.
2. Import it in `src/sim/tuning.ts`, add it to `FILES`, and spread it into `DEFAULT_SIM_TUNING` under `<name>.`.
3. Add `<name>` to `TUNING_FILES` in `tools/tuning-overrides.mjs`, so the dashboard's unsaved values reach runs.

The dashboard finds the file by itself and warns if step 3 is missing.

## 6. Words and content

| What | Where |
|---|---|
| Names | `data/content/names.json`: invented placeholder syllables, `order` says given-first or family-first |
| Chronicle lines | `data/content/chronicle.json`: one template per kind of event |
| News lines | `data/content/news.json` |
| How people speak | `data/content/voice.json`: the style guide and phrases |
| The opening story | `data/content/story.json`: how a house's own past is told at the start (`src/sim/start.ts`) |
| Rank names | the ruleset's `ranks` |
| Screen labels | `src/ui/format.ts` |

Content is data, never plot (`docs/00 §3`).

## 7. Screens

`src/ui` is a plain, unstyled viewer on top of the kept app shell: the device loop, saves, storage, the build (`npm run ui:build`) and the Android wrapper (`npm run app:apk`). It reads only what one house knows (`src/sim/views.ts`, `src/contracts/screens.ts`). A project restyles it or replaces it; the contracts stay.

The map's look (`MAP_STYLE` in `src/map/map-view.ts`) is the map's own, and a project may change it.

## 8. Checklist for a new project

1. Write your ruleset in `src/rules/`, with its tuning file (§5) and per-rank values in `sim.json`.
2. Call `setDefaultRuleset` where the app, the tools and the tests start.
3. Write your law templates, if your world has hidden truths (§4).
4. Replace the names and content files (§6).
5. Run `npm test`. Tests that read the default ruleset's numbers (`skill.*`) will need your ruleset's instead.
6. Run `npm run equilibrium` and `npm run world -- "<seed>" 300` and read what happens. Tune on the dashboard.
7. Re-record the golden hashes when the change was made on purpose: `npm run engine:golden -- --update`.

## 9. Decisions and open questions for the owner

- **Lifespan by rank.** The core still lets rank extend life (`lifespan.*` in `sim.json`: 60 years untrained, 3000 at the top). The balance was tuned around long-lived experts: with a flat lifespan of 70, every family in "Crimson Winter" died out by year 100 (`npm run world`, overrides). Keep it as a knob a project sets, or re-tune the default for ordinary lives?
- **One ruleset per process.** The active ruleset is module state (`rules()`), switched per world. Two worlds under different rulesets cannot step side by side in one process. Fine for a game; say if you need more.
- **Treasures in the core.** Rare treasures are a core mechanism the ruleset opts into (`needsTreasure`). Keep them in the core, or move them out to the rulesets that want them?
