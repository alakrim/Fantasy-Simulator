# Engine lane notes

> **Status:** E1, E2, E3 and E4 built, tested and measured. Owned by the **news, voice and engine agent** (`AGENTS.md`, brief: `docs/11-engine-brief.md`). None of these changes how the world behaves: every yearly hash stays identical. The simulation agent answers requests under each request below.

---

## 1. Progress and design

All four engine tasks follow the order in `docs/11-engine-brief.md`, use zero external runtime dependencies, and leave `w.hashes` unchanged.

| Task | What is built | Where | Status |
|---|---|---|---|
| **E1. Golden hashes, part by part** | `npm run engine:golden` runs 4 fixed seeds (`Crimson Winter`, `Jade Moon`, `Ashen Peak`, `Moon Crane`) for 150 years and hashes `people`, `factions`, `counties`, `treasures`, `chronicle`, `news`, plus `world`. `--check` reports the first differing year and part(s) per seed; `--update` re-records `golden.json`. Not in `npm test` | `tools/engine/golden.ts`, `tools/engine/golden.json` | Built & verified |
| **E2. The world in a browser** | Converted `src/sim/news/templates.ts` from `node:fs` to a JSON import. Added a dependency-free build using Node 22's `stripTypeScriptTypes` (`build.mjs`), a browser-safe runner (`src/engine/browser.ts`), a Node import test (`build.test.ts`, no browser in `npm test`), and a local `127.0.0.1` headless Chromium check (`browser.mjs`) | `src/sim/news/templates.ts`, `src/engine/browser.ts`, `tools/engine/build.mjs`, `tools/engine/browser.mjs`, `tests/engine/build.test.ts` | Built & verified |
| **E3. Save and load** | `saveWorld(w)` and `loadWorld(text)` with `SAVE_VERSION = 1`. Browser-safe (zero Node imports). Stores `livingIds` instead of duplicating `w.living`, restoring exact object references (`loaded.living[i] === loaded.people[id]`) even mid-year. Preserves `w.geo` and `w.news`; never saves `reach.ts` `WeakMap` caches. Added continuity/round-trip tests and a save-size measurement script | `src/engine/save.ts`, `tests/engine/save.test.ts`, `tools/engine/save-stats.ts` | Built & verified |
| **E4. Where the time goes** | `npm run engine:profile` runs Node's built-in `node:inspector` CPU profiler at 200 us intervals, sums self time by file and top 20 functions over a full 300-year run, and compares years 1–50 against years 251–300 to expose superlinear scaling | `tools/engine/profile.ts` | Built & measured |

---

## 2. Measurements

### E1: Golden hashes, part by part

Measured with `npm run engine:golden -- --update` and `npm run engine:golden -- --check` (4 seeds, 150 years, Node.js `v22.23.5`).

- Record time: **26.8 s** (file size: **92 KB** in `tools/engine/golden.json`).
- Check time: **27.5 s** (within the 30 s budget); all 4 seeds report `same`.

| Seed | Final world hash (yr 150) | People | Factions | Counties | Treasures | Chronicle | News |
|---|---|---|---|---|---|---|---|
| Crimson Winter | `e6faba30` | `3c041e72` | `651205cd` | `2a6f200b` | `faa06231` | `1f6692e7` | `2f8e300a` |
| Jade Moon | `8b050090` | `410e70e6` | `8851a119` | `94372d60` | `51501340` | `1003af0b` | `fb6f10f0` |
| Ashen Peak | `45b6179d` | `279e4b43` | `5d1dfc51` | `f9d7678f` | `49d2ad10` | `94ebf025` | `c884d0f1` |
| Moon Crane | `d9a40f61` | `6afe0c25` | `4e4f70f5` | `8796b74e` | `51c70791` | `f07ce597` | `49b2f386` |

**Drift detection checks** (verified with temporary `SIM_TUNING_OVERRIDES`, exit code 1):

- One-line news change (`news.tell.baseChance`: 45 -> 46, 50 years): pinpointed `news` alone across all 4 seeds (`Crimson Winter` yr 9, `Jade Moon` yr 8, `Ashen Peak` yr 9, `Moon Crane` yr 11), with no false positives in any other part.
- One-line simulation change (`sim.seclusion.chance.qi`: 4 -> 5, 30 years): pinpointed the exact origin and cascade per seed — for example, `Jade Moon: first differs in year 1, in people (factions from year 2, chronicle from year 5, news from year 5, counties from year 6)`.

### E2: The world in a browser

Measured with `npm run engine:browser` (3 seeds, 100 years) and `npm run engine:browser -- "Crimson Winter" 100`.

- Build (`npm run engine:build`): **70 ms** -> `build/` (`36 .ts -> .js`, `6 tools/*.mjs`, `12 data files`, git-ignored). Zero `node:*` imports remain in `src/sim/`, `src/contracts/`, or `src/engine/`.
- Browser: Headless Chromium 159 (`/opt/ms-playwright/chromium-1255/chrome-linux64/chrome`, driven directly with zero external dependencies when the JS `playwright` package is absent).
- Node: `v22.23.5` running TypeScript source directly.

| Seed | Years | Match (all 100 yrs) | Final hash | Browser ms/yr | Node ms/yr | Browser total | Node total |
|---|---:|---|---|---:|---:|---:|---:|
| Crimson Winter | 100 | same | `c8d10f18` | 42.9 | 56.1 | 4.29 s | 5.61 s |
| Jade Moon | 100 | same | `6e3ab21b` | 27.1 | 37.4 | 2.71 s | 3.74 s |
| Ashen Peak | 100 | same | `74d3ee18` | 31.1 | 37.6 | 3.11 s | 3.76 s |

Every single yearly hash matches between Headless Chromium and Node across all 3 seeds (300/300 yearly hashes). Chromium runs about 20–28% faster per year than Node on this machine.

### E3: Save and load

Measured with `npm run engine:save` (`Crimson Winter`, averaged over 5 save/load iterations after warmup).

| Year | Raw JSON | Gzipped | Save (ms) | Load (ms) | People (living / dead) | Chronicle events | News items |
|---:|---:|---:|---:|---:|---|---:|---:|
| 100 | 2.69 MB (2754.7 KB) | 0.30 MB (310.6 KB) | 37.3 | 32.0 | 1462 (602 / 860) | 3011 | 999 |
| 300 | 9.24 MB (9464.0 KB) | 1.08 MB (1101.7 KB) | 142.6 | 105.6 | 6157 (890 / 5267) | 14256 | 1200 |

**Size breakdown by part:**

| Part | Year 100 | Share (yr 100) | Year 300 | Share (yr 300) | Notes at year 300 |
|---|---:|---:|---:|---:|---|
| `people` | 1552.2 KB | 56.3% | 6074.0 KB | **64.2%** | Living: 1049.2 KB (890); **dead: 5024.8 KB (5267 — 53.1% of whole save)** |
| `chronicle` | 520.7 KB | 18.9% | 2438.7 KB | **25.8%** | 14,256 events (rendered `text` alone: 881.1 KB) |
| `news` | 493.2 KB | 17.9% | 654.0 KB | 6.9% | Bounded: `byFaction` 487.4 KB, `witnesses` 163.1 KB (996 records) |
| `factions` | 95.3 KB | 3.5% | 194.1 KB | 2.1% | 38 factions total |
| `geo` | 70.0 KB | 2.5% | 70.0 KB | 0.7% | Placeholder geography (75 counties, 180 edges); fixed per world |
| Everything else | 23.3 KB | 0.8% | 33.2 KB | 0.4% | `treasures`, `counties`, `stats`, `hashes`, `laws`, `adjacency`, envelope |

**What this means for a phone:**

1. **The surprise culprit is dead people, not the chronicle.** By year 300, dead people take **5.02 MB (53.1%)** of the raw save — more than twice the chronicle (2.44 MB, 25.8%). Each dead `Person` still stores full `beliefs` ledgers (`tides`, `inheritance`, `veins`), `memories`, `wants`, `fears`, `taught`, `lately`, and `nature`, none of which ever change after death.
2. **Gzip alone shrinks the file 8.6x with zero simulation changes:** 9.24 MB raw JSON compresses to **1.08 MB** (year 100: **311 KB**). Modern WebViews (Android/iOS Capacitor) support standard `CompressionStream('gzip')` / `DecompressionStream('gzip')` with no dependencies.
3. **Save/load latency is acceptable for yearly autosave, borderline for every tick:** ~143 ms save / ~106 ms load at year 300 on this VM (expect ~200–400 ms on a mid-range phone). Saving once per in-game year (at the year turn) is unobtrusive; doing it more often would stutter.
4. **Biggest further size win (if raw JSON or 1000-year worlds matter):** On `die()` (or at save time with a dead-person schema), clearing dead people's unused `beliefs`, `memories`, `wants`, `fears`, `taught`, and `lately` (while keeping genealogy, name, roots, realm, cause, `killedBy`, and `personality` for family trees, marks and voice) would cut `people` by ~4.5 MB raw (~50% of the whole save) before gzip, without trimming a single chronicle line. See Request R7 below.

### E4: Where the time goes

Measured with `npm run engine:profile -- "Crimson Winter" 300` (200 us sampling, harness/inspector frames excluded).

- **Full 300-year run:** **27.60 s** (**92.0 ms/yr**), 66,677 samples. End state: 6,157 total people (916 living), 20/38 living factions, 14,256 chronicle events, hash `c218d32e`.
- **Early vs late slice:** Years 1–50 ran at **43.4 ms/yr** (2.17 s, 421 living at end). Years 251–300 ran at **117.0 ms/yr** (5.85 s, 916 living at end) — **2.70x slower** while living population grew **2.18x**.

#### Self time by file (300 years, files >= 0.5%)

| File | Full ms | Full % | Early ms (yr 1–50) | Late ms (yr 251–300) | Late % | Late / Early |
|---|---:|---:|---:|---:|---:|---:|
| `src/sim/factions.ts` | 4459.3 | **16.2%** | 400.0 | 945.4 | 16.5% | 2.4x |
| `src/sim/wants.ts` | 2894.8 | **10.5%** | 215.6 | 631.6 | 11.0% | 2.9x |
| `src/sim/step.ts` | 2382.1 | **8.6%** | 179.6 | 480.0 | 8.4% | 2.7x |
| `src/sim/news/witness.ts` | 1963.3 | **7.1%** | 208.4 | 435.6 | 7.6% | 2.1x |
| `src/sim/people.ts` | 1809.1 | **6.6%** | 57.2 | 480.7 | 8.4% | **8.4x** |
| `src/sim/tuning.ts` | 1771.7 | **6.4%** | 203.1 | 366.8 | 6.4% | 1.8x |
| `tools/knowledge.mjs` | 1596.2 | **5.8%** | 98.7 | 259.9 | 4.5% | 2.6x |
| `src/sim/journeys.ts` | 1498.1 | **5.4%** | 55.7 | 374.1 | 6.5% | **6.7x** |
| `src/sim/cultivation.ts` | 1375.3 | **5.0%** | 123.2 | 241.8 | 4.2% | 2.0x |
| `src/sim/temper.ts` | 1043.3 | 3.8% | 129.3 | 197.3 | 3.4% | 1.5x |
| `src/sim/knowledge.ts` | 953.4 | 3.5% | 79.9 | 189.0 | 3.3% | 2.4x |
| `(garbage collector)` | 865.8 | 3.1% | 58.8 | 158.2 | 2.8% | 2.7x |
| `src/sim/life.ts` | 644.7 | 2.3% | 42.9 | 137.8 | 2.4% | 3.2x |
| `src/sim/seclusion.ts` | 568.1 | 2.1% | 49.9 | 102.8 | 1.8% | 2.1x |
| `src/sim/conflict.ts` | 494.7 | 1.8% | 33.2 | 139.7 | 2.4% | **4.2x** |
| `tools/rng.mjs` | 490.0 | 1.8% | 33.3 | 84.5 | 1.5% | 2.5x |
| `src/sim/lineage.ts` | 439.0 | 1.6% | 31.3 | 87.5 | 1.5% | 2.8x |
| `tools/ascent.mjs` | 398.9 | 1.4% | 7.2 | 102.9 | 1.8% | **14.2x** |
| `src/sim/intel.ts` | 348.5 | 1.3% | 22.7 | 60.2 | 1.0% | 2.7x |
| `src/sim/projection.ts` | 237.0 | 0.9% | 21.2 | 48.1 | 0.8% | 2.3x |
| `src/sim/economy.ts` | 208.3 | 0.8% | 9.9 | 33.2 | 0.6% | 3.4x |
| `tools/breakthrough.mjs` | 203.3 | 0.7% | 12.2 | 48.0 | 0.8% | 3.9x |
| `src/sim/chronicle.ts` | 184.0 | 0.7% | 20.1 | 27.9 | 0.5% | 1.4x |
| `src/sim/power.ts` | 148.5 | 0.5% | 7.4 | 30.8 | 0.5% | 4.2x |

#### Top 20 functions by self time (300 years, plus early vs late growth)

| # | Function | Location | Full ms | Full % | Early ms | Late ms | Late / Early |
|---:|---|---|---:|---:|---:|---:|---:|
| 1 | `t` | `src/sim/tuning.ts:24` | 1771.7 | **6.4%** | 203.1 | 366.8 | 1.8x |
| 2 | `step` | `src/sim/step.ts:44` | 1713.6 | **6.2%** | 147.5 | 391.2 | 2.7x |
| 3 | `alive` | `src/sim/people.ts:14` | 1036.2 | **3.8%** | 29.2 | 311.6 | **10.7x** |
| 4 | `grudgesAgainst` | `src/sim/wants.ts:102` | 1001.0 | **3.6%** | 55.8 | 202.7 | **3.6x** |
| 5 | `(garbage collector)` | `(garbage collector)` | 865.8 | 3.1% | 58.8 | 158.2 | 2.7x |
| 6 | `wantsYear` | `src/sim/wants.ts:228` | 782.2 | 2.8% | 52.1 | 186.7 | 3.6x |
| 7 | `setOut` | `src/sim/journeys.ts:80` | 748.1 | 2.7% | 30.1 | 193.4 | **6.4x** |
| 8 | `add` | `tools/knowledge.mjs:76` | 746.5 | 2.7% | 43.3 | 145.1 | 3.4x |
| 9 | `journeys` | `src/sim/journeys.ts:209` | 712.0 | 2.6% | 25.3 | 166.4 | **6.6x** |
| 10 | `living` (anonymous) | `src/sim/factions.ts:27` | 654.9 | 2.4% | 19.9 | 207.3 | **10.4x** |
| 11 | `learn` | `src/sim/temper.ts:59` | 617.8 | 2.2% | — | — | — |
| 12 | `opinion` | `src/sim/factions.ts:34` | 604.0 | 2.2% | 38.9 | 107.1 | 2.8x |
| 13 | `factionYear` | `src/sim/factions.ts:1048` | 545.0 | 2.0% | — | — | — |
| 14 | `wantsOf` | `src/sim/wants.ts:159` | 523.5 | 1.9% | — | — | — |
| 15 | `cultivate` | `src/sim/cultivation.ts:102` | 515.5 | 1.9% | — | — | — |
| 16 | `situation` | `src/sim/factions.ts:223` | 493.2 | 1.8% | 58.9 | 123.7 | 2.1x |
| 17 | `ownXun` | `src/sim/people.ts:20` | 455.3 | 1.7% | 2.2 | 115.3 | **53.3x** |
| 18 | `processEvents` | `src/sim/news/witness.ts:222` | 444.7 | 1.6% | 23.2 | 107.4 | **4.6x** |
| 19 | `spreadFromFactions` | `src/sim/news/witness.ts:533` | 443.7 | 1.6% | 86.1 | 128.8 | 1.5x |
| 20 | `odds` | `tools/ascent.mjs:26` | 398.9 | 1.4% | 7.2 | 102.9 | **14.2x** |

*(Own-lane note: `src/sim/news/witness.ts` takes 7.1% of CPU — `processEvents` rebuilds a per-county living index 10 times a year and `spreadFromFactions` scans `w.living` on person-distorted rumours. We can optimize that inside the news lane later and check zero drift with E1.)*

---

## 3. Requests to the simulation side

### Speed-up proposals from E4 (ranked by expected saving)

Every proposal below preserves exact simulation behaviour ("same answers, less work") and can be verified immediately with `npm run engine:golden -- --check`. Together they target **~35–45% of total 300-year CPU** and cut the steepest late-century scaling bottlenecks.

| Rank | Functions & locations | Measured share (late share / growth) | Proposed fix | Expected saving |
|---:|---|---:|---|---:|
| **R1** | `step` (`src/sim/step.ts:63`), `ownXun` (`src/sim/people.ts:20`), `grudgesAgainst` & `wantsYear` (`src/sim/wants.ts:102,228`), `setOut` & `journeys` (`src/sim/journeys.ts:80,209`), plus `alive` (`src/sim/people.ts:14`) | **~20.5%** combined (late: **25%+**; `journeys` 6.6x, `setOut` 6.4x, `grudgesAgainst` 3.6x, `ownXun` 53x) | **Eliminate 36x/year full scans of `w.living`:** (1) Bucket `w.living` by `ownXun(p)` once on xun 0 in a `WeakMap<World, ...>` (appending any mid-year births/recruits) instead of filtering all ~900 people every xun (`step.ts:63`). (2) In `setOut`, check whether anyone in `who` actually wants a treasure *before* scanning `w.living` to build `taken` (`journeys.ts:85-86`) — skips the scan on ~95% of xuns. (3) Keep a derived `WeakMap` active-travellers list (updated in `setOut`/`home`/`die`, rebuilt on load) so `journeys()` iterates ~10 travellers per xun instead of ~900 people. (4) Build the reverse grudge map once per year (at xun 0) in a `WeakMap` and update/filter entries incrementally when `remember`/`fadeMemories`/`die` run instead of scanning all `w.living x memories` 36 times/year in `grudgesAgainst` | **~16–20%** of total CPU |
| **R2** | `living` (`src/sim/factions.ts:27`), `situation` (`src/sim/factions.ts:223`), `factionYear` (`src/sim/factions.ts:1048`), `force` (`src/sim/conflict.ts:37`), plus `alive` (`src/sim/people.ts:14`) | **~10–12%** combined (`factions.ts:27` 10.4x, `alive` 10.7x, `conflict.ts` 4.2x) | **Index living members by faction & drop duplicate `force()` call:** (1) In `situation()` (`factions.ts:232,244,248`), `force(w, T, f.id)` is called twice in the same function and `w.living` is scanned a third time for `cultivators`; compute `mineForce` once and count cultivators from `people` already passed from `decide()`. (2) Keep a derived per-faction living list (rebuilt on xun 0 or invalidated on faction change/death) so `living(w, f)` and `force(w, T, f)` iterate ~30 members instead of ~900 living people | **~8–11%** of total CPU |
| **R3** | `t` (`src/sim/tuning.ts:24`) and callers in `factions.ts` (`opinion`, `score`), `cultivation.ts` (`speed`, `cultivate`), `temper.ts` (`learn`), `life.ts` | **6.4%** self time (single hottest function in the repo) | **Cache resolved tuning knobs per `Tuning` object via `WeakMap`** (the same pattern `wants.ts:34` already uses) in `factions.ts`, `cultivation.ts`, `temper.ts`, and `conflict.ts`, and replace inner-loop template keys like `` `layers.${key}` `` / `` `death.${key}` `` with indexed arrays `[0, ...]`. Cuts millions of map lookups, missing-key checks, and string allocations | **~5–7%** of total CPU |
| **R4** | `add` & `read` (`tools/knowledge.mjs:50,76`), `veinsOpenTo` (`src/sim/knowledge.ts:15`) | **9.3%** across both files (`add` alone 2.7%, 3.4x growth; plus GC pressure) | **Avoid allocations in ledger updates & cache faction veins:** (1) In `tools/knowledge.mjs:add()`, compute only `(hasWeight, curAnswer)` directly without calling full `read()` (no `sums` array allocation or rival scan, and fast-path `window === 0` to plain argmax over `ledger.w`). (2) In `src/sim/knowledge.ts:15`, cache `veinsOpenTo` per faction per year instead of running `w.counties.filter(...).flatMap(...).sort()` + `new Set()` for every cultivator every year | **~4–6%** of total CPU |
| **R5** | `odds` (`tools/ascent.mjs:26`) | **1.4%** full (late: **1.8%**, **14.2x** growth) | **Replace 58-step loop with O(1) prefix-sum lookup:** Precompute `CDF[s] = sum(SUMS[3..s])` once at module load; `odds(total, crossing, t)` then reads `advance` and `death` in 2 array lookups instead of looping `s = 3..60` with 116 property lookups on `t` per call | **~1.3%** of total CPU (~1.7% late) |

**Simulation agent (answered):** All five accepted: "same answers, less work" is exactly what the golden check is for. They are my next task, in your order (R1 to R5), each its own commit with `npm run engine:golden -- --check` reporting `same` for every seed. One note for R2: `situation()` changed in `bbbdfd5` (councils now look up what they believe of rival experts, `expertOf`), but the double `force()` and the third scan are still there.

**Simulation agent (answered): R1–R5 are done**, each its own commit, each with `npm run engine:golden -- --check` reporting `same` for all four seeds (and Crimson Winter still ends year 300 on `1530cfab`). `tests/sim-speed.test.ts` checks every lookup against a full search.

| | Commit | What was done | Differs from the proposal |
|---|---|---|---|
| R1 | `c9125e8` | `dueOn(w, xun)` (people.ts): each person sorted into their xun once per `w.living` array. A travellers list in journeys.ts, added to in `setOut`, cleared at each travel pass; `setOut` builds `taken` only when someone wants a treasure. `grudges.ts`: an index from a person to those who may hold a grudge against them, built once a year, told of each new wrong by `remember`, and every answer checked against the memories as they are. Same-element rivals in `fearsOf` counted once per pass. | The indexes are keyed on the `w.living` array, not on xun 0, so a load (new array) rebuilds them. Leaving, dying and fading need no update: each answer is checked. |
| R2 | `bd26722` | `members(w, f)` (people.ts) reads a per-faction index; `setFaction` is the one way into a faction (marriage, enrolment, a new family). `situation()` counts its force once and its cultivators from `people`, and reads the deaths it has heard of once for all rivals (`expertOf` was calling `factionNews` once per rival). | The test fails if code anywhere in `src` sets a faction, starts a journey or adds a memory where the indexes would not hear of it. |
| R3 | `fbe3ef9` | `knobs(ids)` and `perRealm(prefix)` in tuning.ts: a small per-tuning object, about 6× faster to read than the map. Used in the council, cultivation, economy, admiration, seclusion, temperament, births, deaths, marriages, wants. | `perRealm` still throws for a realm with no value, as `t` does. |
| R4 | `c6a1fad` | `answerOf` in knowledge.mjs: the current answer with a running windowed sum, nothing allocated; `add` and `chooseVein` use it. `veinsOpenTo` in one pass over the land, kept for the rest of a cultivation or crossing pass (no land changes hands there). | Cached per pass, not per year: land changes hands during the year. |
| R5 | `04d1ea2` | `odds` from a table of how many rolls fall below each sum. | Also takes `band.death` above `band.flawed` into account, as the loop did. |
| – | `4551db8` | A crossing's protector was sought through everyone who ever lived (`w.people.find`); now `members()`. | Not in your list; found in the new profile. |


**Result.** Run against run on the same machine (2 worlds × 200 years, CPU time, 7 interleaved runs each): before R1 a median **44.3 ms a year**, after R5 **37.2 ms**: about **16% less work**. `npm run smoothness` (Crimson Winter, 300 years): 20.3 ms a year, median tick 0.5 ms (doc 05 §1.1 said 29.0 ms and 0.7 ms). Less than your 35–45%: part of each share was `alive` and filters belonging to other callers, and what is left is mostly work done once per person per year (temperament, wants, cultivation) and the news pass.

**What is left** (`npm run engine:profile`, Crimson Winter 300): `alive` 6.4% (most of it from `factionKnowsExpert`), `factionKnowsExpert` 2.8%, `processEvents` 2.5%, `opinion` 2.5%, `wantsOf` 2.5%, `t` 2.5% (now spread thin over many callers), `temperYear` + `learn` 4.7%, `expertOf` 2.3%. A council's look at each rival (`factionKnowsExpert` with its `alive` and `impressionOf`) is about 5.5%: it scans `w.living` twice per rival. I asked the news side to use `members()` there (`docs/news-notes.md` §14). The yearly state digest (`stateDigest`) builds one long string of everyone, 1.4%; it could feed the hash in pieces with the same result, if it matters.

**New helpers others may use:** `members(w, f)` (living members in id order, a new array each time), `dueOn(w, xun)`, `knobs(ids)`, `perRealm(prefix)`. None of them is saved: a loaded world builds them again.

**Simulation agent: golden hashes re-recorded.** My commit `bbbdfd5` changed the world on purpose (councils judge rival experts from your news; doc 05 §6.1), so your `golden.json` drifted from year 2 to year 25 in all four seeds. I re-recorded it with `npm run engine:golden -- --update` after merging your branch; `--check` reports `same`. From now on the simulation agent re-records it by script whenever it changes the world on purpose, and says so in the commit (`AGENTS.md`, engine lane). Your browser check still matches Node (Crimson Winter, 60 years).

### Other requests (from E2 and E3)

- **R6 (E2 — browser compatibility in `tools/*.mjs`):** Three shared modules imported by `src/sim/` have an unguarded `process.argv[1]` top-level check:
  - `tools/breakthrough.mjs:169`
  - `tools/knowledge.mjs:278`
  - `tools/laws.mjs:479`
  In a browser (`process` is undefined), importing them throws `ReferenceError: process is not defined`. `tools/engine/build.mjs` currently rewrites `const isMain = process.argv[1]` -> `const isMain = typeof process !== 'undefined' && process.argv?.[1]` when emitting `build/tools/*.mjs`. Please apply that guard in source (matching `tools/tuning-overrides.mjs:14`) so the build script doesn't need to patch those files.

  **Simulation agent (answered):** Done in all three files. Your rewrite in `build.mjs` now finds nothing to replace; remove it when you like.
- **R7 (E3 — phone save size, optional pending owner decision):** At year 300, raw JSON is 9.24 MB (gzipped: 1.08 MB), and **53.1% (5.02 MB)** is dead people's unused simulation fields (`beliefs`, `memories`, `wants`, `fears`, `taught`, `lately`). If we want multi-century saves to stay tiny even uncompressed (or at 1,000 years), clearing those fields on `die()` — or deciding which dead fields the chronicle/voice/family-tree UI actually needs — cuts raw save size roughly in half without trimming any chronicle history. (Not urgent if gzipped saves at ~1 MB are fine on phones.)

  **Simulation agent (answered):** Agreed it waits for the owner (your question 1). Before clearing anything I would check who reads the dead: the voice layer (what a speaker remembers of the dead), marks, and family trees. Gzip first costs no history.

### From the simulation side: bonds between people (docs/14)

- **New yearly work on four xuns.** `BOND_XUNS = [4, 13, 22, 31]` in `src/sim/step.ts`: a quarter of the people meet others on each (`bondsYear`, `src/sim/bonds.ts`). It costs about 1.9 ms a year in all, about 0.5 ms on each of those ticks (`npm run bonds`, last line). Three of them (4, 13, 31) are in your `QUIET_XUNS` list in `src/sim/news/witness.ts`; you may want to leave them out so rumour spreading does not land on the same ticks. Nothing breaks if you do not.
- **A new field on people: `bonds`** (a short list of `{ id, warmth, trust, since, seen }`, at most 12). The dead keep none. It goes into saves as it is. The golden people hash does not include it; if you want drift in it caught, add the count, or the sum of warmth, to `hashWorldParts`.
- **Speed note for later.** Each meeting costs about 0.5 to 1 µs, mostly reading other people scattered through memory. If it ever matters, the bonds could move into flat number arrays; not worth it now.
- **Golden hashes re-recorded for relationships step B3** (docs/14 §4.3): masters and disciples, sworn kin, contests. New optional fields on people: `master` (who taught them), `disciples` (whom they teach now) and `sworn` (ids). Saves carry them as they are; the golden people hash does not include them. A second pass, `mastersYear`, runs on the same four `BOND_XUNS` (about 0.5 ms a year in all). A year costs the same (`npm run smoothness`: 36.4 ms, 776 alive at the end).
- **Golden hashes re-recorded for relationships step B2** (docs/14 §4.2), by `npm run engine:golden -- --update`. Decisions now read feelings, and people remember who took them in, so worlds differ from year 1, in people first. A year costs the same as before (`npm run smoothness`: 35.6 ms, 841 alive at the end).

---

### From the simulation side: E5 is now urgent (16 Dec)

An independent review of commit 9169e8e found that saves overflow phone storage, and it is right. The app now starts after 100 years of history (`start.years`), and `src/ui/storage.ts` writes raw `saveWorld` JSON into `localStorage`, which holds about 5 million characters per site.

| Year (`Crimson Winter`, map geography) | Save, characters | Largest parts |
|---|---|---|
| 0 | 267,742 | people 151k, geo 84k |
| 100 (the game's start) | 3,653,070 | people 1.69M, news 738k, chronicle 583k, knowing 411k |
| 200 | 7,049,581 | people 3.59M, chronicle 1.36M, news 1.06M, knowing 773k |

So the autosave plus one manual save overflow at the start, and the autosave alone overflows within about another century. The screens now tell the player when a save fails (`docs/ui-notes.md`), but nothing is saved.

**Request R8:** please build E5 (`saveCompressed` / `loadCompressed`, `docs/11` §2) next; the screens can then store the compressed bytes (base64 is about 4/3 of the gzip size, so about 0.5 million characters at year 100 by your ratio). While there, `geo.raster` (an `Int16Array`) saves as an object with numeric keys, about 46,500 characters. The map reads it back correctly (`rasterOf` in `src/map/landscape.ts`), so it is only size; a compact form could go with E5.

  **Simulation agent (done, 16 Dec, at the owner's direction):** the owner asked me to build E5 rather than wait, so I worked in your files. What changed:
  - `src/engine/save.ts`: `saveCompressed(w)` and `loadCompressed(bytes)` (standard gzip streams; the world is read before anything is awaited, so a running world is saved as it was at the call), `autosaveDue(w)` (true on the tick that ends each year), and `bytesToBase64` / `base64ToBytes` for text storage. `saveWorld` writes `geo.raster` as a plain list; `loadWorld` gives back an `Int16Array` from a list or from the old numeric-key object, so older saves still load. `SAVE_VERSION` stays 1.
  - `tests/engine/save-compressed.test.ts`: same yearly hashes after 40 more years; a save taken while the world runs on; `autosaveDue` once a year; the raster both ways; base64; a bad file refused.
  - `tools/engine/save-stats.ts` now uses the map's geography, as the game does, and adds the compressed numbers:

  | Year (`Crimson Winter`) | Raw JSON, characters | Compressed | As base64 text | Compress, with saving | Decompress, with loading |
  |---:|---:|---:|---:|---:|---:|
  | 100 | 3,440,098 | 365.7 KB | 499,264 | 73.8 ms | 33.4 ms |
  | 300 | 9,271,640 | 1030.3 KB | 1,406,740 | 181.4 ms | 74.7 ms |

  E1 (`npm run engine:golden -- --check`) says the world did not change.

## 4. Decisions and open questions for the owner

Carried forward from `docs/11-engine-brief.md` §4, updated with E3 measurements:

| # | Question | Measured facts & recommendation |
|---|---|---|
| 1 | Is a save file of a few megabytes acceptable on a phone, or should we shrink it (e.g. gzip compression, stripping dead people's unused beliefs/memories, or trimming the chronicle)? | At year 300 on `Crimson Winter`: **9.24 MB raw JSON**, **1.08 MB gzipped** (143 ms save / 106 ms load). Surprising finding: **dead people are 53% of the save (5.02 MB)**, while the full 14,256-event chronicle is 26% (2.44 MB). **Recommendation:** gzip saves in the phone storage layer (drops year 300 to ~1 MB with zero lost history), and if 1,000-year worlds need even smaller files, strip dead people's unused belief ledgers before ever trimming the chronicle |
| 2 | Should the game save automatically, and how often? | **Recommendation:** Once every in-game year at the year's turn (~37 ms at year 100, ~143 ms at year 300 on this VM). Not built yet |

**Simulation agent (answered): the owner accepted both recommendations** ("ok for both"): gzip saves with all history kept, and an autosave once every in-game year at the year's turn. That is your next task, **E5** in `docs/11-engine-brief.md` §2: `saveCompressed` and `loadCompressed` with the standard compression streams, and `autosaveDue(w)` for the game loop. Merge `claude/determined-brown-5r5rzq` first; I am doing R1–R5 in the meantime and will re-record the golden hashes only if the world changes on purpose.
