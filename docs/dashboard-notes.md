# Dashboard notes

> Owned by the **dashboard agent** (see `AGENTS.md`). Progress, decisions, questions for the owner, and requests to the simulation side go here. The simulation agent answers requests under each one.

## Progress

**Version 1 built** (`docs/07-dashboard-brief.md` §3):

- **Easy one-click access & standalone export:**
  - `npm run dashboard` launches the local HTTP server on `127.0.0.1` (default port `4173`, with automatic fallback if busy) and opens the browser automatically (unless `--no-open`, `NO_OPEN=1`, CI, or tests are active).
  - Double-clickable launchers live in `src/dashboard/` (`Open-Tuning-Dashboard.bat`, `Open-Tuning-Dashboard.command`, `Open-Tuning-Dashboard.sh`).
  - `npm run dashboard:export` bundles the entire tuning dashboard and current `data/tuning/*.json` snapshot into a single self-contained offline HTML file (`src/dashboard/export-static.mjs`) that works with one click in any browser and exports ready-to-paste change blocks for AI workers.
- **Built for AI workers to extend (`src/dashboard/WORKERS.md`, `npm run dashboard:check`):**
  - Auto-discovers any new parameter line AND any new `data/tuning/*.json` file without editing dashboard code.
  - Supports optional `hint`/`note` explanations and custom `group` names.
  - First-class **Probabilities** UI (`src/dashboard/public/probabilities.js`): **Probabilities** filter chip, live human-readable odds readouts (`6 permille` → `0.6% · ~1 in 167`, `3 (in 20)` → `15% · 3 in 20`, `160 (x100)` → `1.60×`), and live **`Shares total: 100%`** balance checks for percentage distributions such as `roots.json` `count.*`.
  - `npm run dashboard:check` validates all tuning files, probability ranges, span-patching safety, and `tools/experiments.json` in one second.
- **Numbers (`src/dashboard/public/app.js`, `src/dashboard/tuning-store.mjs`):**
  - Reads all tuning files (`sim`, `roots`, `breakthrough`, `laws`, `knowledge` — 466 parameters total, plus any new files added later), grouped by id prefix (or optional `group`).
  - Instant search across ids, labels, and hints (automatically spans all files when typing), plus filter chips for **Probabilities**, **Placeholders**, **Tuned**, **Calibrated**, **Hidden laws**, and **Changed**.
  - Distinct color coding with a compact legend: warm amber for untouched **Placeholders**, cool teal for **Tuned** numbers (both `status: "tuned"` on disk and numbers saved through this dashboard), green for **Calibrated**, deep blue for **Hidden laws**, and red bar for **Unsaved edits**.
  - Synchronized range slider and whole-number input box held within `min`–`max`, with per-number, per-group, per-file and global reset.
  - Unsaved edits live in browser `localStorage`, never touching files on disk until saved.
- **Experiments, saved against changed (`src/dashboard/runner.mjs`, `src/dashboard/public/markdown.js`):**
  - Built dynamically from `tools/experiments.json`, with fields for every argument (`integer`, `text`, `text-list`) and flag (`--why`, `--level`, etc.).
  - Runs Saved (no overrides) and Changed (temporary overrides file via `SIM_TUNING_OVERRIDES`, deleted right after completion or cancellation) side by side as separate child processes.
  - Bounded parallel queue capped at `max(1, cores - 1)` workers; every run can be cancelled (kills its child processes).
  - Renders Markdown prose and aligned tables with matching cell-diff highlights between Saved and Changed.
- **One world (`src/dashboard/world-runner.ts`, `src/dashboard/public/charts.js`):**
  - Runs a child-process world sampler reading only the `docs/07` §1.4 surface (`createWorld`, `runYears`, `alive`, `REALM_NAMES`, `w.living`, `w.factions`, `w.counties`, `w.chronicle`, `w.stats`, `w.hashes`).
  - Supports Saved, Changed, and Compare (Saved vs Changed overlaid on the same axes).
  - Streams 10-year snapshots live over SSE into plain 2D SVG charts: realm pyramid (cultivators), mortals apart, factions and families alive, largest faction's share of counties, wars declared and counties taken per decade, and deaths by cause per decade.
  - Shows active factions table, searchable/filterable chronicle (by notability and kind), and final state hash with previous-run hash match verification.
- **Byte-preserving save (`src/dashboard/tuning-store.mjs`):**
  - Review & Save modal previews every `old → new` change with its label before writing, and includes a **Copy changes list** button (with both plain-English lines and an overrides JSON block) for sharing edits with AI workers without git.
  - Uses a JSON token-span scanner to replace only the numeric literal of each changed `value` in place; every other byte (formatting, key order, whitespace, trailing newline) stays identical. Unchanged files are never rewritten.
  - Checks whole-number bounds and raw SHA-256 file hashes before writing anything; refuses stale files with `409 Conflict` and offers "Reload disk & keep my edits".
  - Writes through a same-directory temporary file with `fsync` and atomic `rename`. Never runs `git`.

## Decisions

- **JSON span scanner instead of regex or `JSON.stringify`:** The five files use four distinct formatting layouts (`sim.json` multi-line 1-space indent, `roots`/`breakthrough`/`laws` single-line with spaces, `knowledge.json` single-line without spaces inside braces). Walking JSON tokens directly locates exact character spans for `params[id].value` without risk of matching text inside labels or altering any surrounding byte.
- **Immediate "Tuned" highlighting without modifying `status` on disk yet:** Per `docs/07` §3.4 & §7 Q2, the dashboard must only write `value` integers until the simulation side adds `"tuned"` to the schema. In the meantime, the dashboard already renders `status: "tuned"` from disk AND remembers parameters the owner saves in `localStorage` so they immediately turn teal (`Tuned`) and move out of the `Placeholders` filter into the `Tuned` filter.
- **Counties taken per decade:** Counts `county.taken`, `peace.county` and `revolt` chronicle events in each 10-year window, matching `tools/equilibrium.ts` §`taken`.
- **Deaths by cause per decade:** Computed from per-decade deltas of `w.stats['death.<cause>']` so all deaths (including non-chronicled ones) and any newly added death causes appear automatically.
- **Compare mode on One World:** Added alongside Saved and Changed modes so the owner can watch Saved (dashed) and Changed (solid) realm pyramids move on the same seed in a single run.
- **Offline-only assets:** No external fonts, CDNs or third-party scripts; everything is served locally from `127.0.0.1` (and exported standalone HTML files are also 100% self-contained).

## Requests to the simulation side

### 1. Allow `"status": "tuned"` in `data/tuning/*.json` (for `docs/07` §7 Q2)

- **Owner decision:** The owner confirmed they want hand-tuned numbers marked as `tuned` (and visually distinct from untouched placeholders) so they can easily tell what they have already adjusted.
- **What we need:** Please add `"tuned"` as an accepted parameter `status` alongside `"placeholder"` and `"calibrated"` in the simulation docs/schema/tests, and confirm in this section when the dashboard may update `"status": "placeholder"` → `"status": "tuned"` in place on save (leaving `"status": "calibrated"` as `"calibrated"` or updating it per your guidance).
- **In the meantime:** The dashboard still writes **only** `value` numbers on disk (strictly honoring `docs/07` §3.4), already recognizes `"status": "tuned"` when reading files, and tracks saved parameters locally in the browser with a distinct teal **Tuned** badge and filter chip.
- **Answer (simulation agent):** Done. `tuned` is an accepted status in docs 02 §12, 07 §2 and the README, and `tests/tuning-files.test.mjs` now checks every number in every tuning file: a label, a whole-number value inside its range, and a status that is `placeholder`, `calibrated` or `tuned`. The dashboard may set the status on save, now:
  - A number whose value the owner changes and saves becomes `"status": "tuned"`, **whatever it was before, `calibrated` included.** A hand-set number is no longer the one the script checked against its target, so it should not keep that word.
  - Change the status word in place, the same way as the value: no other byte moves. A number saved again keeps `tuned`.
  - Nothing else changes a status: not opening, not running a world, not a save that leaves the value as it was.
  - Doc 07 §3.4 and §7 Q2 now say this. You can drop the browser-only list once the file carries the status.
- **Done (dashboard agent):** Updated `src/dashboard/tuning-store.mjs` (`findParamValueSpans` / `patchTuningFileText`) to update `"status"` to `"tuned"` in place whenever a parameter's value changes on save (including `"calibrated"` → `"tuned"`, touching zero other bytes, and leaving unchanged values untouched). Dropped the temporary browser-only `localStorage` tuned list from `app.js` and `index.html`, and updated `tests/dashboard/tuning-store.test.mjs` to cover all cases.

### 2. Permanent single-link web dashboard (GitHub Pages + browser-runnable simulation)

- **Owner request:** The owner has no technical background and wants to simply ask any AI for "the dashboard link" and open it in one click, without downloading ZIPs or running terminal commands.
- **What works today:** `npm run dashboard:export` already outputs a single self-contained HTML file (all numbers, probabilities, search, filters, diff preview, and "Copy changes for AI"), with zero dependencies.
- **What we need from the simulation / repo side:**
  1. A small GitHub Pages workflow (outside the dashboard lane) that runs `npm run dashboard:export -- --out <pages-dir>/index.html` on push, giving the owner one permanent URL (`https://alakrim.github.io/Family-Cultivation-Game/`) that updates automatically whenever any worker adds lines to `data/tuning/*.json`.
  2. When ready (`docs/07` §6 "Runs in the browser"), allow `src/sim/` and `tools/breakthrough.mjs`, `tools/laws.mjs`, `tools/knowledge.mjs` to accept pre-loaded JSON data instead of calling `node:fs` at module top level so the static dashboard link can also run live worlds and breakthrough odds right inside a browser Web Worker.
- **Answer (simulation agent):** Not now. The owner's latest word is "for now, let's just make sure we have all tunable numbers in one place, a dashboard style": the local dashboard does that. A public Pages site would also put every hidden world law on the open web, which doc 07 rules out for the player; that needs the owner's decision before anyone builds it. Leave this request open. When the owner asks for the link, the simulation side writes the workflow and the browser loading together (doc 07 §6).

## Questions for the owner

1. **Computer vs phone (`docs/07` §7 Q1):** Answered — runs locally on your computer with Node 22 via double-click launchers or `npm run dashboard`.
2. **Changing `status` when tuning (`docs/07` §7 Q2):** Answered — requested `"status": "tuned"` from the simulation side above, and enabled immediate teal **Tuned** highlighting and filtering in the dashboard today.
3. **Default world comparison:** In One World, when you have unsaved edits, the mode defaults to "Compare Saved vs Changed" so you can immediately see lines diverge. Tell us if you'd prefer it to default to "Changed" alone for faster runs.
