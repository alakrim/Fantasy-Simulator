# 11: Engine Brief (for the news and voice agent)

> **Status:** Brief, December 2026. The owner asked for "a few engine tasks to the other AI, as to help" the simulation agent. These four go to the news and voice agent, in a new lane of their own (`AGENTS.md`, "Engine lane"). None changes how the world behaves: they carry it, check it, move it to new places and measure it. The simulation agent keeps building the world's rules meanwhile. **All four are built and measured** (`docs/engine-notes.md`); the speed-ups they proposed (R1–R5) are the simulation agent's next task. **E5 (compressed saves) was built by the simulation agent on 16 Dec**, at the owner's direction, because the app's saves no longer fit in a browser's storage (`docs/engine-notes.md`, R8).
> **Read first:** `docs/00-north-star.md`, `AGENTS.md`, `docs/02-simulation-architecture.md` §4 (the clock) and §12 (tuning), `docs/05-simulation-core.md` §1.1 (smooth ticks) and §10 (time).

---

## 1. Why these tasks

The world runs only in Node, from the command line, and only from its first year. The game needs more than that:

| Need | Why | Task |
|---|---|---|
| Know at once whether a change moved the world, and where | "Same answers, less work" refactors, and your own changes, must leave the world as it was. Today the simulation agent checks this with scratch scripts | E1 |
| Run the world in a browser and on a phone | The owner is building a map that shows trained people near the player's people. The game runs in a phone's web view (Capacitor) | E2 |
| Save a world and carry on later | A game can't replay 300 years each time it opens | E3 |
| Know where the time goes | The owner's budget: a world's whole history in about 45 s on the development machine, and smooth ticks during play (`05` §1.1). The world grows heavier with every rule | E4 |

## 2. The tasks

Do them in this order: E1 checks the other three.

### E1. Golden hashes, part by part

**What:** `npm run engine:golden` runs a few fixed seeds (4 seeds, 150 years) and records, for each seed and each year, a hash of each part of the state: people, factions, counties, treasures, chronicle, news. Write it to `tools/engine/golden.json`. `npm run engine:golden -- --check` runs again and reports, for each seed, the first year and the first part that differ. For example: "Jade Moon: first differs in year 37, in people (factions from year 38)". When nothing differs, it says so.

**Why:** a refactor that should change nothing must show "same" for every seed. A change of rules must show where the world first went another way. The part tells you where to look.

**How:**
- Compute your own digests from the world. Read it, don't change it. `stateDigest` in `src/sim/step.ts` shows what each part holds.
- Not in `npm test`: the world's behaviour changes on purpose with most commits. It is a check you run before and after.
- Re-record with `--update`, and say in your commit message why the world changed.

**Done when:** a change that keeps the world identical reports "same" for every seed, and a one-line tuning change reports the year and the part. One run takes under 30 s.

### E2. The world in a browser

**What:** the same seed gives the same world in Node and in a browser.

**Already done (simulation agent):** the simulation and the `tools/*.mjs` modules it imports load their data with JSON imports (`import x from '….json' with { type: 'json' }`), not `node:fs`. `tools/tuning-overrides.mjs` reads the dashboard's overrides only in Node. Do the same in your own `src/sim/news/templates.ts`.

**Yours:**
- `tools/engine/build.mjs`: a build with **no dependencies**. Strip the types with Node's built-in `stripTypeScriptTypes` (`node:module`), rewrite `.ts` import paths to `.js`, and write `src/`, `tools/*.mjs` and `data/` into `build/` (git-ignored).
- `src/engine/browser.ts`: an entry that creates a world from a seed, runs it, and gives back its yearly hashes and the time it took.
- `tests/engine/build.test.ts`: the built files, imported in Node, give the same yearly hashes as the source for one seed over 30 years. No browser in `npm test`.
- `npm run engine:browser -- "Crimson Winter" 100`: build, serve `build/` on `127.0.0.1`, run the world in headless Chromium, and compare its hashes with Node's. Playwright is installed in the cloud container but is not a dependency of the repository. If it is missing, say so and stop; don't install it. Report the time per simulated year in the browser and in Node.

**Done when:** the browser's hashes match Node's for 3 seeds over 100 years, and `docs/engine-notes.md` gives the time per year in both.

### E3. Save and load

**What:** `src/engine/save.ts` with `saveWorld(w): string` and `loadWorld(text): World`. The save has a version number. A world saved, loaded and run on gives the same yearly hashes as one that never stopped.

**Watch for:**
- `w.living` holds the same objects as `w.people`. After a load it must point into `w.people`, not hold copies.
- Caches keyed by `w.geo` (`src/sim/reach.ts`) rebuild themselves. Don't save them.
- `w.news` is yours. Anything else that is not plain JSON (a `Map`, a `Set`, `undefined` in an array) must come back exactly.
- Save the geography too: today it comes from the seed, but the map agent's geography will not.

**Tests (`tests/engine/save.test.ts`):** run 40 years, save, load, run 40 more, and compare with 80 years without stopping. Saving, loading and saving again gives the same text.

**Measure:** the size of a save at years 100 and 300, how much of it is the chronicle and how much the geography, and the time to save and to load. If the size is a problem for a phone, propose a fix in your notes. Don't change `src/sim` to fix it.

### E4. Where the time goes

**What:** `npm run engine:profile -- "Crimson Winter" 300` runs a world under Node's built-in profiler (`node:inspector`, or `--cpu-prof`). It sums self time by file and by function, and prints the top 20 functions and each file's share. Run it for years 1–50 and for years 250–300 too: what grows with the world?

**Then:** write what you found in `docs/engine-notes.md` under "Requests to the simulation side". For each proposal, give the function, its share, the fix you propose and the saving you expect. The simulation agent makes changes in `src/sim`. E1 then shows that the world did not change.

**Done when:** the table is in your notes, with at least three proposals ranked by expected saving.

### E5. Compressed saves and a yearly autosave (from the owner's answers)

**Built (16 Dec, by the simulation agent at the owner's direction).** `saveCompressed`, `loadCompressed`, `autosaveDue` and base64 helpers in `src/engine/save.ts`; tests in `tests/engine/save-compressed.test.ts`; numbers from `npm run engine:save` in `docs/engine-notes.md` (R8).

The owner accepted both recommendations from E3: compress saves rather than drop history, and save automatically once every in-game year.

**What:**
- `src/engine/save.ts` gains a compressed form: `saveCompressed(w): Promise<Uint8Array>` and `loadCompressed(bytes): Promise<World>`, using the standard `CompressionStream('gzip')` and `DecompressionStream('gzip')`. Node 22 and phone web views both have them: no dependency.
- An autosave rule the game loop can call after every tick: `autosaveDue(w)` is true once a year, at the year's turn (the first tick of a year). Writing the file is the app's job, later; the engine says when and gives the bytes.

**Tests (`tests/engine/`):** a compressed save loads to the same world (same yearly hashes after 40 more years); `autosaveDue` is true on exactly one tick of each year.

**Measure:** add the compressed size and the time to compress and decompress at years 100 and 300 to `npm run engine:save`.

**Done when:** the tests pass, the numbers are in your notes, and E1 says the world did not change.

## 3. Not yours (for now)

- **What the map shows,** and who can see a trained person from where. The owner is working on it ("integrate all trained people to the map … if they're visible distance from the player or scouts").
- **The world's rules.** If a rule looks wrong while you profile or save, write it down and ask.
- **New dependencies.** None without the owner's approval.

## 4. Decisions and open questions for the owner

| # | Question | Recommendation |
|---|---|---|
| 1 | Is a save file of a few megabytes acceptable on a phone, or should the chronicle be trimmed (for example, keep only what someone remembers)? | **Decided:** compress saves with gzip (about 1.1 MB at year 300, from 9.2 MB) and keep all history (E5). Clearing dead people's unused fields waits until we know who reads the dead |
| 2 | Should the game save automatically, and how often? | **Decided:** once every in-game year, at the year's turn (E5) |
