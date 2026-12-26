# Working on this repository

This is a **simulation core with no setting**, taken from a game project and stripped down so new projects can be built on it. **Read `docs/00-north-star.md` before any design or code work, `docs/17-building-on-the-core.md` for how a project plugs in, and `AGENTS.md` for your lane.**

Several agents may work here at once, each in a lane (`AGENTS.md` says which files are whose): the simulation agent (`src/sim`, `src/rules`, `src/ai`, `src/contracts`, `tools`, `data`, `tests/*`, the numbered docs (`docs/00-…`, `docs/02-…`, …)), the news agent, who also builds the voice layer and engine work (news: `src/sim/news`, `tests/news`, `tools/news`, `data/tuning/news.json`, `data/content/news.json`, `docs/news-notes.md`, brief `docs/08-news-brief.md`; voice: `src/voice`, `tests/voice`, `tools/voice`, `data/tuning/voice.json`, `data/content/voice.json`, `docs/voice-notes.md`, brief `docs/09-voice-brief.md`; engine: `src/engine`, `tests/engine`, `tools/engine`, `docs/engine-notes.md`, brief `docs/11-engine-brief.md`), a map agent (`src/map`, `tests/map`, `demo/map`, `vendor/atlas`, `docs/map-notes.md`), a screens agent (`src/ui`, `tests/ui`, `app`, `android`, `capacitor.config.*`, `docs/ui-notes.md`, brief `docs/16-screens-brief.md`) and a dashboard agent (`src/dashboard`, `tests/dashboard`, `docs/dashboard-notes.md`). Never edit another lane: agents other than the simulation agent write requests in their own notes file (`docs/<lane>-notes.md`), and the simulation agent answers there. Add every new measurement script to `tools/experiments.json`, which the dashboard reads.

The goal is a truly simulated world: organizations made of individuals, behaviour that comes from people's personalities, goals, beliefs and situations, and history that emerges from conditions instead of scripts. A faction turns peaceful when a peaceful leader is chosen; a hermit answers as themself; nothing is true because a type says so.

## Before proposing anything, check

- **Is it a mechanism, or a special case?** Rules that name a kind of person, faction or place ("the old do X", "only rank Y knows", "the zealous order will Z") are scripts. Rewrite them as general rules plus conditions.
- **Does it come from individuals?** Faction behaviour goes through members, a leader and a council.
- **Does it act on beliefs, not truth?** Knowledge comes from evidence (`docs/03-world-laws.md` §6).
- **Is the player special?** They must not be. Anyone reachable can be asked or attacked, and there is no free lunch.
- **Did I measure it?** Use an experiment script or a test, not an assertion in prose.
- **Is it the core's, or a project's?** The core has no setting. What power is, what the hidden truths are and what things are called belong to a ruleset and content files (`docs/17`). Keep project flavour out of `src/sim`.

## Rules from the owner

- **Never modify the `Map-Generator` repository.** Only this one.
- **Ask the owner questions** when a decision is theirs. Do not invent lore, cosmology or metaphors to fill gaps.
- **AI keys are for dialogue** (and a few cases to be decided). The simulation decides; the AI only voices. Only `src/ai/client.ts` calls a model (OpenRouter, then NanoGPT; `z-ai/glm-5.3-flash`); nothing in `src/sim` imports it.
- **Every balance number** goes in `data/tuning/*.json`, with a label, a range and a status. Placeholders are fine.
- **Determinism:** integer math only, `tools/rng.mjs` for all randomness, stable ordering. No `Math.random`, and no floating point in state.
- **Branch:** develop on `claude/cool-franklin-askk9k`. No pull requests unless asked.
- **Commits:** no model names in commits, code or docs.

## Commands

```bash
npm test               # every *.test.mjs and *.test.ts under tests/
npm run laws           # hidden laws and who believes what, under the example ruleset (docs/03)
npm run world -- "Crimson Winter" 300 [--why]   # run a world and read its history (docs/05)
npm run equilibrium    # stagnation, collapse, hegemony over many seeds (docs/05 §8)
npm run leaders        # same factions, different leaders (docs/05 §9)
npm run succession     # who comes to lead: blood, heirs, elections (docs/05 §5.4–5.5)
npm run mercy          # what untrained kin cost a family, kept or turned out (docs/05 §2.1)
npm run standing       # victories, devotion, plots and coups (docs/05 §5.6)
npm run heights        # deterrence, duels between experts, ruin and wounds (docs/05 §6.1)
npm run land           # what land costs: ruling time, quarrels, spread, upkeep (docs/05 §6.2)
npm run treasures      # rare treasures: who seeks, who fights, who waits (docs/05 §6.3)
npm run provision      # plenty and hard times in a household (docs/05 §2.2)
npm run lives          # whether temperament shapes a life (docs/06 §1.1)
npm run temper         # how far experience moves temperament (docs/06 §3.1)
npm run wants          # what people want and fear (docs/06 §3.3–3.4)
npm run seclusion      # who withdraws and why (docs/06 §3.6)
npm run journeys       # who sets out, what they find, who they meet (docs/06 §3.5)
npm run rivals         # what councils believe of rival experts, from news (docs/05 §6.1)
npm run text           # what a house reads: stored news against the line engine (docs/19)
npm run lines          # how full the line bank is; draft lines with the model (docs/19 §3)
npm run smoothness     # how evenly a year's work is spread over its ticks (docs/05 §1.1)
npm run bonds          # acquaintances, friends, rivals; what members feel for leaders (docs/14)
npm run masters        # masters and disciples, sworn kin, rivals from contests (docs/14 §4.3)
npm run engine:golden -- --check   # which year and part first differs; --update after a change made on purpose (docs/11)
npm run dashboard      # the tuning dashboard on 127.0.0.1 (docs/07); unsaved values reach runs via SIM_TUNING_OVERRIDES
npm run ui:build       # build the plain app into build/app (docs/16)
npm run ai:check       # does the language model answer? keys in .env (docs/10)
npm run app:apk        # build the Android debug APK (docs/16 §4: JDK 21, Android SDK 36)
npm run lanes -- sim   # files changed outside the simulation lane (or: news,voice,engine,fixes, map, ui, dashboard)
```

Node.js 22.18+ (it runs the TypeScript in `src/` directly: erasable syntax only, so no enums, namespaces or parameter properties). No runtime dependencies in the simulation; the app shell's (Capacitor) are the screens agent's, each approved by the owner.

## Docs style

Plain words, short sentences, tables for comparisons. Each doc opens with a status block and ends with decisions and open questions for the owner. Numbers in docs come from the scripts; say which script.
