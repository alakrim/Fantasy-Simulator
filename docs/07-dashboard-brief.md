# 07: Brief for the Tuning Dashboard

> **Status:** Draft 1. Written by the simulation side for the agent who builds the dashboard. The owner approves changes.
> **Read first:** `00-north-star.md` (the goal), `AGENTS.md` (your lane and its rules), this document, then `02-simulation-architecture.md` §12 (the original plan for the dashboard).
> **Milestone:** M2.5 in `02` §14. Proof that it works: the owner tunes how deadly life is and sees the realm pyramid change.
> **Your notes and requests:** `docs/dashboard-notes.md` (create it). The simulation agent answers there.

---

## 0. The job in one paragraph

Every balance number in the game lives in `data/tuning/*.json`: 852 of them in December 2026 (`npm run dashboard:check` counts them), almost all placeholders. The owner means to tune them on a dashboard ("Put placeholders for now; I will fine-tune this later on the dashboard"). Today the only way to see what a number does is to ask the simulation agent to run a script and paste its tables. The dashboard is a **developer web page, run locally**, that lets the owner:
1. read and change every number;
2. run any measurement with the changed numbers, side by side with the saved ones;
3. run one world and watch its realm pyramid, its factions and its history;
4. save the numbers back to the files as a small diff they can review and commit.

It is a tool for the developer, not part of the game. It never decides anything in the world and never changes how the simulation works.

## 1. What already exists

### 1.1 The tuning files

| File | Numbers | Read by | Layout on disk |
|---|---|---|---|
| `data/tuning/sim.json` | 415 | `src/sim/tuning.ts`, as one flat map `T` | One field per line, indented by one space |
| `data/tuning/roots.json` | 20 | `src/sim/tuning.ts`, ids prefixed `roots.` in `T` | One number per line |
| `data/tuning/breakthrough.json` | 43 (6 calibrated, 2 hidden) | `tools/breakthrough.mjs` | One number per line |
| `data/tuning/laws.json` | 37 | `tools/laws.mjs` | One number per line |
| `data/tuning/knowledge.json` | 25 | `tools/knowledge.mjs` | One number per line, no spaces inside braces |
| `data/tuning/news.json` | 0 so far | `src/sim/tuning.ts`, ids prefixed `news.` in `T` | Written by the news agent (`08-news-brief.md`); one field per line, indented by one space |
| `data/tuning/voice.json` | 0 so far | `src/sim/tuning.ts`, ids prefixed `voice.` in `T` | Written by the voice layer (`09-voice-brief.md`), from the same agent |

Read the list of files from `TUNING_FILES` in `tools/tuning-overrides.mjs`, not from this table: files are added as the game grows (news.json came after this brief).

Each file has `system`, `title`, `doc` (where the numbers are explained) and `params`. Each number has:

| Field | Meaning |
|---|---|
| `label` | What it does, in words. Show it; it is how the owner reads the file |
| `value` | An integer. Some are negative (41 of them) |
| `min`, `max` | The range the owner may set |
| `unit` | Sometimes: `%`, `solar terms`… |
| `status` | `placeholder` (a guess), `calibrated` (checked against a target) or `tuned` (set by the owner by hand) |
| `hidden` | Sometimes `true`: a hidden world law. The developer may see it; the player never does |

Ids group by their first part: `seclusion.*`, `plot.*`, `provision.*`, `death.*` and so on. That is the natural grouping for pages.

### 1.2 Running with unsaved numbers (built for you)

`tools/tuning-overrides.mjs`: when the environment variable `SIM_TUNING_OVERRIDES` names a JSON file like

```json
{ "sim": { "seclusion.calm": 3 }, "breakthrough": { "difficulty.foundation": 30 } }
```

then every Node process started with it uses those numbers instead of the saved ones, for every file in `TUNING_FILES`. The files on disk are never touched. An unknown file or id, or a value that is not an integer, stops the run with an error naming it. Tested in `tests/tuning-overrides.test.mjs`.

So **every run should be a child process** with this variable set: the experiments, the world page, everything. Write the overrides file to the OS temp folder and delete it afterwards.

### 1.3 The experiments (built for you)

`tools/experiments.json` lists every measurement script: id, file, title, what it measures, the doc section it feeds, its arguments with defaults and ranges, and roughly how long it takes. Each prints **markdown**: headings, sentences and tables. The simulation agent adds every new script to this list (a test checks it), so a page built from the list grows by itself.

Run one as `node <file> <args...>` from the repository root, with Node 22.18 or later. The `.ts` files run directly in Node; there is no build step.

### 1.4 One world, for the world page

The world page needs to look inside a running world. Write a small runner script in your lane that imports these and prints samples as JSON lines. This is the part of the simulation you may read; if any of it changes, the simulation agent says so in your notes file.

| What | Where |
|---|---|
| `createWorld(seed)`, `runYears(w, years)` | `src/sim/world.ts`, `src/sim/step.ts` |
| Who is alive: `alive(p)` over `w.living` | `src/sim/people.ts` |
| A person's `realm` (0 Mortal … 6 Return to the Void), `faction`, `born`, `died`, `cause` | `src/sim/types.ts` (`Person`); names in `REALM_NAMES` |
| A faction's `name`, `kind` (family, sect, mercenary), `ended` (−1 while alive), `leader` | `src/sim/types.ts` (`Faction`) |
| Who owns each county: `w.counties[i].owner` | `src/sim/types.ts` |
| The history: `w.chronicle`, each event with `year`, `kind`, `text`, `notability` (0 to 3) | `src/sim/types.ts` (`ChronicleEvent`) |
| Counters: `w.stats` (keys like `event.death.battle`; more appear over time) | |
| A hash of the world's state each year: `w.hashes` | Same seed and numbers give the same hashes |

A 300-year world takes about 5 seconds; the experiments take 1 to 120 seconds each (`seconds` in the manifest).

## 2. Who it is for, and where it runs

- **The owner, on a computer, in a browser,** at `http://127.0.0.1:<port>`, started with `npm run dashboard` (your script). Not on the phone, and not inside the game (question 1).
- **It shows the truth.** True odds and hidden laws are fine here: the full truth is for the developer (`00` §2). None of it may leak into the game.

## 3. What to build (version 1)

Build in this order; each part is useful alone.

### 3.1 The numbers

- Every file, grouped by id prefix, with search over ids and labels.
- For each number: label, value, range, unit and status. **Placeholders stand out.** Hidden laws are marked.
- Change a value with a slider and a number box, held to whole numbers within `min`–`max`.
- Changed values are marked against the saved ones, with "reset" per number, per group and for everything.
- The unsaved changes live in the page (and may be kept in the browser's storage), not in the files.

### 3.2 Experiments, saved against changed

- A page per entry in `tools/experiments.json`, with its arguments as fields (defaults from the manifest).
- **Run saved and changed side by side**: the same script twice, once without overrides and once with the unsaved changes. Render both outputs' markdown, tables included, next to each other.
- Show which changes were in effect, how long it took, and a way to cancel (kill the child processes).
- Run several in parallel, up to the computer's cores less one.

The owner's first use will likely be `seclusion` (`06` §3.6): change `seclusion.chance.refinement`, run, compare.

### 3.3 One world

- Seed and years; run with the saved or the changed numbers.
- Over time, every 10 years:
  - **the realm pyramid**: people alive at each realm, mortals apart, since they outnumber the rest;
  - factions and families alive, and the largest faction's share of counties;
  - wars declared and counties taken per decade;
  - deaths by cause per decade.
- The chronicle, filterable by notability and by kind, and searchable.
- The last state hash, so the owner can see that two runs were the same world.
- Draw charts as plain SVG. Keep them simple and readable: axes, labels, no 3D, and a legend where there is more than one line.

### 3.4 Saving

- **Show the diff first**: each changed number, old → new, with its label.
- **Change only the `value` numbers**, in place in the text. Every other byte stays the same: layout, order, labels, the trailing newline. A save with no changes rewrites nothing. A save that changes one number changes one line of `git diff` for the value, plus one for its status the first time it becomes `tuned` (on `breakthrough.json`, where a number sits on one line, both changes fall on that line).
- **Check before writing:** each value is an integer within its range, and the file has not changed on disk since the page read it. If it has (someone pulled new numbers), reload and re-apply the changes, or refuse with a clear message. Never overwrite a change you did not read.
- Write to a temporary file and rename it over the old one, so a crash cannot leave half a file.
- Never add, remove or rename a number, and never change a label, range or unit.
- **Status:** a number whose value the owner changes and saves becomes `"status": "tuned"`, whatever it was before, `calibrated` included: a hand-set number is no longer the one the script checked. Change the status word in place, like the value. Nothing else changes a status (question 2, decided).
- **The owner commits.** The dashboard never runs git.

## 4. Rules

These are in `AGENTS.md` too.

1. **A view and a runner, never a mind.** No change to the simulation's behaviour, files or numbers from your code, except saving values the owner chose.
2. **Your lane only:** `src/dashboard/**`, `tests/dashboard/**`, `docs/dashboard-notes.md`, and `package.json` scripts named `dashboard` or starting with `dashboard:`. Check with `node tools/check-lanes.mjs dashboard origin/claude/determined-brown-5r5rzq`.
3. **No dependencies.** Node built-ins only (`node:http`, `node:child_process`, `node:fs`, `node:os`, `node:worker_threads`) and a plain HTML, CSS and JavaScript page. If you think you need a package, ask the owner in your notes first.
4. **Local only.** Listen on `127.0.0.1`. No network calls, no AI calls, nothing sent anywhere.
5. **Never commit tuning values.** Only the owner's saves change `data/tuning/`, on their machine. In tests, work on copies of the files in a temporary folder.
6. **`npm test` stays green.** Put your tests in `tests/dashboard/` and name them `*.test.mjs` or `*.test.ts`. Tests must not start a browser or keep a port open.
7. **Need something from the simulation?** A new sample, a new field, a fix: write a request in `docs/dashboard-notes.md` under "Requests to the simulation side" and keep working without it.
8. **Ask the owner** when a choice is theirs: write the question in your notes.

## 5. Done when

| Check | How |
|---|---|
| The owner can start it with one command | `npm run dashboard` prints the address |
| Every number in every tuning file can be found, read and changed | Search for `seclusion.calm`; change it |
| An experiment runs saved against changed | Change `death.qi`, run `lives`: the two "died of illness" rows differ |
| The pyramid moves with the numbers | One world, 300 years: raise `death.qi` and the Qi Condensation line falls |
| Same seed and numbers, same world | The same run twice shows the same hash |
| Saving is a clean diff | Change one number in each file and save: `git diff` shows exactly those lines |
| Saving refuses stale files | Edit a value on disk by hand after loading; saving warns instead of overwriting |
| Bad input cannot reach a file | A value out of range or not a whole number is refused |
| Tests | Round trip with no changes gives identical bytes for every file in `TUNING_FILES`; one change gives a one-line diff; a stale file is refused; the experiments list renders; a run's overrides reach the child process |

## 6. Later (not version 1)

These come from `02` §12; do not start them before version 1 is done and the owner has used it.
- **Target ranges**: the owner sets "experts usually occupied: 60–80%"; runs say whether each target is met.
- **Many seeds**: one measurement over 100 seeds, with spread.
- **Pages per system** with live views, such as breakthrough odds that move as you drag.
- **Runs in the browser**, if the owner wants the dashboard on the phone (question 1).

## 7. Questions for the owner

| # | Question | Recommendation |
|---|---|---|
| 1 | Will you run the dashboard on a computer with Node 22, or must it work on your phone? | A computer first: the simulation runs in Node today. A phone version needs the simulation to run in a browser, which is more work on both sides |
| 2 | ~~When you tune a number by hand, should its `status` change?~~ **Decided: yes, to `tuned`.** The tests accept it (`tests/tuning-files.test.mjs`) and §3.4 says when the dashboard sets it | — |
