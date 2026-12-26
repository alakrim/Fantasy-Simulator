# Rules for AI agents working in this repository

> **Kept from the project this core came from (Dec 2026).** The lanes are how that project split its work between agents. A project built on the core may keep them, merge them, or drop them; say so here.

Several AI agents work in this repository at the same time. Each has a **lane**: the files it may change. Everything outside your lane is **read-only for you**. If you need something outside your lane, write a request (below) and leave it to the agent who owns it, or to the owner.

**Everyone reads `docs/00-north-star.md` first.** The goal is a truly simulated world: organizations made of individuals, behaviour that comes from people's personalities, goals and beliefs, and history that emerges from conditions, never from scripts.

## Lanes

### Map agent

The map agent makes the world visible: it integrates the ATLAS renderer and provides the geography. Your brief is `docs/04-map-requirements.md`. Your contract is `src/contracts/map.ts`.

**You may create and change only:**
- `src/map/**`: the integration layer: the geography generator adapter, the renderer glue and map modes.
- `tests/map/**`: your tests. Name them `*.test.mjs` or `*.test.ts` so `npm test` runs them.
- `demo/map/**`: demo pages.
- `vendor/atlas/**`: a pinned build of the ATLAS SDK from Map-Generator, with a `VERSION` file naming the commit. Keep it to the files you need.
- `docs/map-notes.md`: your progress notes, measurements, decisions, and requests to the simulation side.
- In `package.json`: only scripts whose names start with `map:`.

**Read-only for you:**
- `src/contracts/**`: if the contract must change, write a request in `docs/map-notes.md` under "Contract change requests". Explain the change and why, and keep working against the current contract.
- `src/sim/**`, `tools/**`, `data/**`, `tests/*` (files directly in `tests/`), the numbered docs (`docs/00-…`, `docs/01-…`, …), `README.md`, `CLAUDE.md`, `AGENTS.md`.

**Rules of the lane:**
1. **The map is a view, not a mind.** Never write simulation state, never decide anything the simulation decides (movement, combat, travel time beyond the geography's `days`, who owns what). Report what the player touched as `MapEvent`s.
2. **Only the `Geography` flows into the simulation**, once per world. It must be integer-only, deterministic on every device, and runnable headless in Node (`docs/04` §2.5).
3. **Never invent** factions, people, relations, events or lore. Placeholder names from a seeded generator are fine; mark them as placeholders.
4. **Never show what the player's family does not know**, and never try to get the true world laws. The projection you receive is already filtered.
5. **No network calls and no AI calls** from map code. The game is offline.
6. **No new runtime dependencies** without the owner's approval. Dev-only tools are fine if you write the reason in `docs/map-notes.md`. Never commit files over 2 MB, except the pinned ATLAS build.
7. **`npm test` must stay green.** Don't edit, skip or loosen anyone else's tests. Fix your own.
8. **Do not modify the `Map-Generator` repository from here.** If the owner has also asked you to work in Map-Generator, that work happens in that repository and arrives here only as a new pinned build in `vendor/atlas/`.

### Screens agent

The screens agent builds the game's screens and the app around them: layout, art, UI and UX, options, and the Capacitor shell that makes it an Android app. The owner works with you closely on how it looks and feels; nothing here sets a style. Your brief is `docs/16-screens-brief.md`. What a house knows, for the screens, is in `src/contracts/screens.ts`.

**You may create and change only:**
- `src/ui/**`: the screens and the code that runs the game on the device (the loop that steps the world, saves, options).
- `tests/ui/**`: your tests. Name them `*.test.mjs` or `*.test.ts` so `npm test` runs them.
- `app/**`: the app's web root and its assets (art, fonts, icons).
- `android/**`, `ios/**`, `capacitor.config.*`: the native shell.
- `docs/ui-notes.md`: your progress, decisions, questions for the owner, and requests to the simulation side.
- In `package.json`: scripts named `ui` or starting with `ui:` or `app:`, and `dependencies` and `devDependencies` (each new one with the owner's approval); `package-lock.json`.

**Read-only for you:** everything else. You import from `src/sim`, `src/engine`, `src/voice`, `src/map` and `src/contracts`; you never change them.

**Rules of the lane:**
1. **Show what the house knows, not the truth.** Read people and houses through `src/sim/views.ts`, the map through `projectFor` (`src/sim/projection.ts`), and the chronicle as heard. Never read `w.people` or `w.factions` straight onto a screen: they hold what nobody in the house could know.
2. **Never write world state.** The player acts through the simulation's acts (coming: `docs/14-relationships.md` B5) like anyone else; a screen never sets a field. Saving and loading go through `src/engine/save.ts`.
3. **Never decide.** Odds, outcomes and costs are the simulation's. A screen may show a number only if the house knows it.
4. **Offline first.** The game runs with no network. The model voice is optional and goes through the voice layer, which calls `src/ai/client.ts`; never call a provider yourself, and never put a key in the app.
5. **`npm test` must stay green.** Don't edit, skip or loosen anyone else's tests. Build output goes in git-ignored folders; never commit an APK or a key store.
6. **Need something from the simulation?** Write a request in `docs/ui-notes.md` under "Requests to the simulation side", and keep working without it.

### Dashboard agent

The dashboard agent builds the tuning dashboard: a developer web page, run locally, where the owner reads and changes every balance number, runs the measurements with the changed numbers next to the saved ones, watches one world unfold, and saves the numbers back. Your brief is `docs/07-dashboard-brief.md`.

**You may create and change only:**
- `src/dashboard/**`: the local server, the runners and the page.
- `tests/dashboard/**`: your tests. Name them `*.test.mjs` or `*.test.ts` so `npm test` runs them.
- `docs/dashboard-notes.md`: your progress notes, decisions, questions for the owner, and requests to the simulation side.
- In `package.json`: only the script `dashboard` and scripts whose names start with `dashboard:`.

**Read-only for you:** everything else, including `data/tuning/**`, `tools/**` (you run the scripts there, and read `tools/experiments.json` and `tools/tuning-overrides.mjs`), `src/sim/**` and `src/contracts/**`.

**Rules of the lane:**
1. **A view and a runner, never a mind.** Never change how the simulation behaves, and never decide anything the simulation decides.
2. **The dashboard writes only tuning values the owner chose to save**, on the owner's machine, and only the `value` numbers, with every other byte of the file left as it was (`docs/07` §3.4). You never commit changes to `data/tuning/`. Tests work on copies.
3. **Unsaved numbers reach a run only through `SIM_TUNING_OVERRIDES`** (`docs/07` §1.2): every run is a child process.
4. **Local only:** listen on `127.0.0.1`; no network calls, no AI calls.
5. **No dependencies** without the owner's approval: Node built-ins and a plain HTML, CSS and JavaScript page.
6. **`npm test` must stay green.** Don't edit, skip or loosen anyone else's tests. Tests must not open a browser or leave a port open.
7. **Need something from the simulation?** Write a request in `docs/dashboard-notes.md` under "Requests to the simulation side", and keep working without it.

### News agent

The news agent is a second simulation agent. It builds who sees what happens, what they make of it, how word of it travels, what one person can tell of another's strength, and later the names for what someone has become. Your brief is `docs/08-news-brief.md`.

**You may create and change only:**
- `src/sim/news/**`: your part of the simulation. `index.ts` keeps `newsYear` and `newsDigest`, which the simulation calls; `types.ts` keeps `NewsState`, everything you store under `w.news`.
- `tests/news/**`: your tests. Name them `*.test.mjs` or `*.test.ts` so `npm test` runs them.
- `tools/news/**`: your measurement scripts.
- `data/tuning/news.json`: your balance numbers (read into `T` as `news.<id>`).
- `data/content/news.json`: your text templates.
- `docs/news-notes.md`: your design, measurements, decisions, questions for the owner, and requests to the simulation side.
- In `package.json`: only the script `news` and scripts whose names start with `news:`.
- In `tools/experiments.json`: only entries for your own scripts (`tools/news/…`). Every measurement script you add to `package.json` must have one.

**Read-only for you:** everything else, including the rest of `src/sim/**` (you read it, import from it and call its functions), `data/tuning/sim.json`, `data/content/chronicle.json`, `src/contracts/**` and the numbered docs.

**Rules of the lane:**
1. **Evidence, not decisions.** You decide who saw, heard and believes what. What people then do (flee, send gifts, go to war) is the simulation agent's. Offer functions; ask for them to be used.
2. **Never write state outside `w.news`.** Read anything; change nothing else in the world. If your part needs something stored on a person or a faction, ask.
3. **Same simulation rules:** integer math, randomness only through `src/sim/util.ts` with stream names starting `NEWS/`, stable ordering, every number in `data/tuning/news.json`. Your part must leave a world's run deterministic: the yearly hashes must match between two runs.
4. **No AI calls, no network, no new dependencies.**
5. **`npm test` must stay green.** Don't edit, skip or loosen anyone else's tests.
6. **Need something from the simulation?** Write a request in `docs/news-notes.md` under "Requests to the simulation side", and keep working without it.

### Voice layer (also the news agent's)

The news agent also builds the voice layer: people answer as themselves. The simulation decides what a person knows, what they will tell and how they feel about who asks; the model, when the owner switches it on, only puts it into words. Your brief is `docs/09-voice-brief.md`. You own this lane and the news lane: check both at once with `node tools/check-lanes.mjs news,voice`.

**You may create and change only:**
- `src/voice/**`: the voice layer: frames, what a person will say, the template voice and the model voice.
- `src/text/**` and `tests/text/**`: the line engine, which chooses and fills lines from the bank for whoever reads them (`docs/19`).
- `data/content/lines.json`: the line bank. Every line must pass `checkBank`.
- `tests/voice/**`: your tests. Name them `*.test.mjs` or `*.test.ts` so `npm test` runs them.
- `tools/voice/**`: your measurement and demonstration scripts.
- `data/tuning/voice.json`: your balance numbers (read into `T` as `voice.<id>`).
- `data/content/voice.json`: your text templates and the model's style guide.
- `docs/voice-notes.md`: your design, measurements, decisions, questions for the owner, and requests to the simulation side.
- In `package.json`: only the script `voice` and scripts whose names start with `voice:`.
- In `tools/experiments.json`: only entries for your own scripts (`tools/voice/…`).

**Read-only for you:** everything outside this lane and the news lane.

**Rules of the lane:**
1. **The simulation decides; the model speaks.** What a person says (which facts, told truly, kept back or bent) is decided by deterministic rules in your lane. The model only words it, and never chooses an outcome.
2. **Nothing said changes the world.** Voice code writes no world state, not even under `w.news`. If talking should leave a memory or change an opinion, ask.
3. **Beliefs, not truth.** A frame holds only what the speaker knows or believes. Never the true world laws, never a hidden fact they have no evidence of.
4. **No invented lore.** Templates and the style guide use plain words and say only what the world state says. Ask the owner about tone.
5. **The network only for the model voice, and only through `src/ai/client.ts`** (the simulation agent's client: OpenRouter, then NanoGPT, model `z-ai/glm-5.3-flash`, keys from the environment; `docs/10-ai.md`). Never call a provider yourself, and never commit or log a key. Tests and measurement scripts never call the network: pass `ask` a fake `fetch`. The template voice is the default and works offline; the model voice speaks only when a key is set.
6. **Same simulation rules** for frames and decisions: integer math, randomness only through `src/sim/util.ts` with stream names starting `VOICE/`, stable ordering, every number in `data/tuning/voice.json`. The model's words are recorded and never fed back into the simulation.
7. **Nothing in the clock.** The voice layer is called by tools and, later, the game; it adds no work to `step()`.
8. **No new dependencies** (use Node's built-in `fetch`). **`npm test` must stay green.** Don't edit, skip or loosen anyone else's tests.

### Engine lane (also the news agent's)

The news agent also does engine work: tasks that carry the world without changing it. Check the world part by part, run it in a browser, save and load it, and find where the time goes. Your brief is `docs/11-engine-brief.md`. You own this lane, the news lane and the voice lane: check them at once with `node tools/check-lanes.mjs news,voice,engine`.

**You may create and change only:**
- `src/engine/**`: save and load, the browser entry, and anything else that carries the world without being one of its rules.
- `tests/engine/**`: your tests. Name them `*.test.mjs` or `*.test.ts` so `npm test` runs them.
- `tools/engine/**`: your build, check and measurement scripts, and the golden hashes file. The simulation agent re-records `tools/engine/golden.json` when it changes the world on purpose, with `npm run engine:golden -- --update` and never by hand, and says so in the commit.
- `docs/engine-notes.md`: your progress, measurements, decisions, questions for the owner, and requests to the simulation side.
- In `package.json`: only the script `engine` and scripts whose names start with `engine:`.
- In `tools/experiments.json`: only entries for your own measurement scripts (`tools/engine/…`).

**Read-only for you:** everything outside your three lanes, including all of `src/sim/**` except `src/sim/news/**`.

**Rules of the lane:**
1. **Carry the world; never change it.** A build, a save and load, or a profile must leave every yearly hash as it was (`w.hashes`). If a rule looks wrong, write it down and ask.
2. **Speed-ups to the simulation are requests.** Propose them in `docs/engine-notes.md` with the function, its share of the time and the saving you expect. The simulation agent makes the change.
3. **No new dependencies, no AI calls, and no network** except a local server on `127.0.0.1` for the browser check. Playwright may be on the machine; it is not a dependency. If it is missing, say so and stop.
4. **`npm test` must stay green.** Don't edit, skip or loosen anyone else's tests. No test opens a browser or leaves a port open: the browser check is a script, not a test.
5. **Build output goes in `build/`**, which git ignores. Never commit it.

### Fixes (also the news agent's)

The news agent also makes three fixes to the simulation that the owner gave it (14 Dec): no one knows what they could not know, things are seen when they happen, and actions take time, need means and cost something real. Your brief is `docs/13-fixes-brief.md`. Check all your lanes at once with `node tools/check-lanes.mjs news,voice,engine,fixes`.

**You may create and change only:**
- `src/sim/actions/**` and `src/sim/knowing/**`: the action and its accounts, and the store of beliefs (or keep the store in `src/sim/news/`).
- `tests/fixes/**`, `tools/fixes/**`, `docs/fixes-notes.md`; in `package.json` only scripts whose names start with `fixes:`; in `tools/experiments.json` only entries for `tools/fixes/…`.
- **Lent to you while the fixes last** (the simulation agent stays out of them): `src/sim/intel.ts`, `src/sim/economy.ts`, `src/sim/conflict.ts`, `src/sim/treasures.ts`.
- **Shared with the simulation agent:** `src/sim/factions.ts`, `src/sim/life.ts`, `src/sim/wants.ts`, `src/sim/journeys.ts`, `src/sim/chronicle.ts`, `src/sim/types.ts`, `src/sim/step.ts`, `data/tuning/sim.json`, `data/content/chronicle.json`, and `tools/engine/golden.json` (re-recorded by script, `npm run engine:golden -- --update`, when a fix changes the world on purpose; say so in the commit).

**Rules of the lane:**
1. **Shared files, named functions.** Before you change a function in a shared file, name it in `docs/fixes-notes.md` under "Functions I am changing". The simulation agent names its own in `docs/14-relationships.md` and `docs/15-minds.md` (§7). Neither changes a function the other has named.
2. **Merge `claude/cool-franklin-askk9k`** before you start and before every push. Small commits.
3. **Same simulation rules:** integer math, randomness only through `src/sim/util.ts`, stable ordering, every number in `data/tuning/*.json` with a label, a range and a status. Mechanisms, not scripts: no rule names a kind of person, faction or place.
4. **`npm test` must stay green.** Don't edit, skip or loosen anyone else's tests.

### Simulation agent

The simulation agent owns the simulation, the rulesets (`src/rules/**`) and the world-laws framework.
- **Lane:** `src/sim/**` except `src/sim/news/**`, `src/sim/actions/**` and `src/sim/knowing/**`, `src/rules/**`, `src/ai/**` (the language-model client), `src/contracts/**`, `tools/**` except `tools/news/**`, `tools/voice/**`, `tools/engine/**` and `tools/fixes/**`, `data/**` except `data/tuning/news.json`, `data/content/news.json`, `data/tuning/voice.json` and `data/content/voice.json`, `tests/*`, the numbered docs (`docs/00-…`, `docs/01-…`, …), `README.md`, `CLAUDE.md`, `AGENTS.md`, `package.json` except `map:`, `ui`, `ui:`, `app:`, `dashboard`, `news`, `voice` and `engine` scripts and the dependencies, and `tools/engine/golden.json`, re-recorded by script after a change to the world made on purpose.
- **It does not touch** the map agent's lane (`src/map/**`, `tests/map/**`, `demo/map/**`, `vendor/atlas/**`, `docs/map-notes.md`), the screens agent's (`src/ui/**`, `tests/ui/**`, `app/**`, `android/**`, `ios/**`, `capacitor.config.*`, `docs/ui-notes.md`), the dashboard agent's (`src/dashboard/**`, `tests/dashboard/**`, `docs/dashboard-notes.md`), the news lane, the voice lane, the engine lane, or the files the fixes lane has alone or on loan (above). In the files shared with the fixes lane it changes only the functions it has named.
- **It answers requests** in `docs/map-notes.md`, `docs/ui-notes.md`, `docs/dashboard-notes.md`, `docs/news-notes.md`, `docs/voice-notes.md`, `docs/engine-notes.md` and `docs/fixes-notes.md`, under the request.
- **It keeps `tools/experiments.json` complete:** every new measurement script goes in it (`tests/experiments.test.mjs` checks).

## Branches and git

- **Work only on the branch the owner gave you.** The simulation agent uses `claude/cool-franklin-askk9k`. Never push to another agent's branch. If the owner gives two agents the same branch, fetch and merge before you push (`git fetch origin <branch> && git merge --no-edit FETCH_HEAD`); never force-push.
- **Never force-push, rebase or rewrite history** on a branch someone else pushes to. Never delete branches.
- **No pull requests and no merges** unless the owner asks.
- **Small commits** with clear messages. Never commit secrets, API keys or personal information.
- **Check your lane before pushing:**
  ```bash
  node tools/check-lanes.mjs <map|ui|dashboard|news,voice,engine,fixes|sim> origin/claude/cool-franklin-askk9k
  ```
  It lists every changed file outside your lane. Fix anything it reports before you push.

## Shared rules (everyone)

- **Determinism:** simulation state uses integer math only and `tools/rng.mjs` for randomness, in a stable order. No `Math.random` in anything that affects the world.
- **Every balance number lives in `data/tuning/`.**
- **The AI voices; the simulation decides.** AI keys are for dialogue only, and only the voice layer uses them (`docs/09-voice-brief.md`).
- **Ask the owner** when a decision is theirs. Write the question in your notes; don't guess at lore or design.
