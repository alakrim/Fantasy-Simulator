# 02: Simulation Architecture

> **Status:** rewritten for the core (Dec 2026), from the architecture of the project this core came from. Describes what is built. Read with `00-north-star.md`. What a project adds on top is in `17-building-on-the-core.md`; how the world runs, with measurements, is in `05-simulation-core.md`.

## 0. Goals and non-goals

**Goals**

1. **A truly simulated world** (`00`): factions are their people, and behaviour comes from temperament, goals, beliefs and situation.
2. **Deterministic.** The same seed and the same choices give the same history, on any machine (§5).
3. **Truly seeded.** Each seed draws its own map, people and hidden laws (`03`).
4. **Runs on a phone.** Three centuries of a province in seconds on a laptop; a tick well under a frame on a mid-range phone (§13).
5. **A core with no setting.** What power is and what things are called come from a ruleset (`17`).

**Non-goals:** authored plot, a model that decides anything (§9), special rules for the player.

## 1. Engine and stack

**TypeScript + Capacitor.** Node.js 22.18+ runs the TypeScript in `src/` directly (erasable syntax only: no enums, namespaces or parameter properties). The same code runs in a browser (`npm run engine:browser`) and in the Android app (`npm run app:apk`). The simulation has no runtime dependencies.

## 2. Layers

| Layer | Where | Reads | Writes |
|---|---|---|---|
| Simulation | `src/sim`, `src/rules` | tuning, content | the world |
| News | `src/sim/news` | the world | `w.news` only |
| Knowing and actions | `src/sim/knowing`, `src/sim/actions` | the world | beliefs, actions, the wealth ledger |
| Voice | `src/voice`, `src/ai` | the world, read-only | nothing in the world |
| Engine | `src/engine` | the world | saves |
| Contracts | `src/contracts` | | the shapes the map and screens read |
| Map | `src/map`, `vendor/atlas` | the contracts | pixels |
| Screens | `src/ui`, `app` | the contracts and views | the player's settings and saves |
| Dashboard | `src/dashboard` | tuning, experiments | tuning files, on save |

Data lives in `data/tuning/*.json` (numbers) and `data/content/*.json` (names and words).

## 3. World model and scale

| Thing | What it holds |
|---|---|
| **World** | seed, ruleset id, year and tick, geography, laws, counties, factions, people, chronicle, treasures, news, beliefs, actions, the wealth ledger, yearly hashes |
| **County** | the map's unit: owner, common people (`populace`), unrest, local wealth; fertility and minerals in the geography |
| **Faction** | family, order or company: leader, council, seat, wealth, grain, relations, records (`archive`), archivist |
| **Person** | a full agent: temperament, hidden aptitudes (`comprehension`, `fortune`), gift, rank and progress, memories, bonds, wants and fears, beliefs |
| **Treasure** | a rare thing that lies somewhere, is held, kept in a store, or used up |

A sample world: 75 counties in 3 regions, 17 houses and about 150 notable people at the start, 700 alive after 200 years (`npm run world -- "Crimson Winter" 200`). The common people are counted per county, not simulated one by one.

## 4. Time

- **Ticks make a year:** `clock.ticksPerYear` of them (36 by default, about ten days each; `src/sim/clock.ts`). The screens show seasons ("early spring") from the tick.
- **Work is spread over the year.** Each person reckons their year on their own tick, each faction settles and decides on its own tick, and the world's yearly passes (lives, marriages, intel, treasures, economy, news) each have a tick of their own (`src/sim/step.ts`, `05` §1.1).

### 4.1 Time controls

The app plays in real time with pause (1×, 2×, 3×) and can **advance until** something: the next tick, the next year, the next piece of news, the next rise in rank. Both run the same ticks, so the world is the same either way. `npm run smoothness` measures how evenly a year's work is spread.

## 5. Determinism

1. **Integer math only.** No floating point in state.
2. **Counter-based randomness:** `rand(seed, stream, ...keys)` from `tools/rng.mjs`, where `stream` names the decision. A draw depends only on its keys, not on how many draws came before, so a change in one corner does not reshuffle the world.
3. **Stable order:** ids are array indices, and everything is iterated in id order.
4. **Checked:** the world is hashed once a year (`stateDigest`). `npm run engine:golden -- --check` says which year and which part (people, factions, counties, treasures, chronicle, news) first differs.

No `Math.random`, no `Date.now()` in the simulation.

## 6. Agents

### 6.1 Temperament and hidden aptitudes

Eight traits from 0 to 100: **ambition, pride, prudence, ruthlessness, loyalty, greed, guile, zeal.** Drawn at birth from the parents (`nature`), then moved by what happens (`06` §3.1). Hidden: `comprehension` and `fortune` (−3..3), and the ruleset's `gift`. Others learn of them only by watching.

### 6.2 Wants and fears

Each grown person holds a few wants and fears, weighed once a year from temperament, situation and what they know (`06` §3.3–3.4).

### 6.3 Decisions: a council, not a script

Each faction's year, its leader and council score the options (expand, consolidate, recruit, raid, war, peace, ally…) from **their own** temperament, grudges, kin and beliefs. Votes are weighted by standing; the faction does what the council chooses. Every voice is kept, so `npm run world -- <seed> <years> --why` shows why. Change the leader, and the choices change (`05` §9).

### 6.4 Everyone under the same rules

There are no per-type behaviour rules: not for kinds of faction, not for the powerful, not for the player.

## 7. Social systems

### 7.1 Opinion is held by people

What one person thinks of another is theirs alone (`14`). Standing is how a leader's own people see them (`05` §5.6).

### 7.2 Memory

People remember what others did to them and to their kin: helped, betrayed, humiliated, killed kin. Memories are kept small, fade, and drive grudges, revenge and fear.

### 7.3 Relationships

Acquaintances, friends, rivals, masters and disciples, sworn kin (`14`).

### 7.4 Marriage and blood

Families arrange marriages; children inherit temperament and the ruleset's gift. A family is its blood; who was raised under its roof matters too (`05` §5.4).

### 7.5 Succession

Each house has its custom: blood, a named heir, or an election. A new leader brings their own temperament, so a succession can change what the house does (`05` §5.4–5.5).

### 7.6 Word of mouth

Who saw what, what they made of it, and how word travels, is the news layer's (`08`).

### 7.7 Combat (abstract)

Battles, raids and duels are resolved from strength. The ruleset says what a person's rank and training are worth (`Ruleset.power`); numbers, home ground, wounds and arts honed in seclusion add or take away (`src/sim/conflict.ts`, `power.ts`).

## 8. Events and the chronicle

The **chronicle** is the append-only log of what happened: kind, people, factions, county, notability. Its text comes from templates in `data/content/chronicle.json`. The player sees only the part their own people witnessed or heard of; the developer sees all of it.

## 9. The voice layer

People answer as themselves (`09`). The simulation decides what a person knows and will tell; a language model, if switched on, only words it (`10`). Only `src/ai/client.ts` calls a model. The model never sees the true laws.

## 10. The map

The map is drawn by ATLAS (`vendor/atlas`, from the separate Map-Generator repository, which is never modified from here). The simulation makes the geography (`src/sim/geo`, `src/map/geography.ts`); the map draws what one house knows (`src/contracts/map.ts`, `04`).

## 11. Saves and testing

- **Saves:** the whole world, compressed (`src/engine/save.ts`). A loaded world steps on exactly as the original.
- **Tests:** `npm test` runs every `*.test.ts` and `*.test.mjs` under `tests/`.
- **Experiments:** each measurement script is listed in `tools/experiments.json`, which the dashboard reads.

## 12. Tuning and the dashboard

Every balance number is in `data/tuning/*.json` with a label, a range and a status (`placeholder`, `calibrated`, `tuned`). The simulation reads one flat map (`src/sim/tuning.ts`). The dashboard (`npm run dashboard`, `07`) changes values, runs experiments with unsaved values (through `SIM_TUNING_OVERRIDES`), and saves a clean diff. What stays in code: units and scales (100 for percent, 1000 for permille), and array indices.

## 13. Performance

| Measure | Now |
|---|---|
| 200 years of "Crimson Winter" | about 6 s on the development machine (`npm run world`) |
| Where the time goes | `npm run engine:profile` |
| How evenly a year is spread | `npm run smoothness` |

## 14. Decisions and open questions for the owner

- The stack (TypeScript + Capacitor) and the map (ATLAS) are kept from the original project. Say if a new project needs something else.
