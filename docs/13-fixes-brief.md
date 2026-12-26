# 13. Brief: three fixes for the second simulation agent

> **Status:** Brief, 14 Dec. The owner gives these three fixes to the second simulation agent (the news, voice and engine agent). The simulation agent wrote this brief from what it found in the code, and meanwhile builds two of the owner's three additions: relationships (`docs/14-relationships.md`) and minds and plans (`docs/15-minds.md`). The fixes and the additions meet in a few places, listed in §5. Your lane for this work is in `AGENTS.md` ("Fixes"). Your notes go in `docs/fixes-notes.md`.

The owner's words, in short: build universal mechanisms, not scripted outcomes. Every system works with the others, stays deterministic, respects what people know, and stays cheap enough for a phone.

## 1. Fix 1: no one knows what they could not know

**The owner:** decisions still read the truth about enemy strength, wealth, location, hidden grudges and undiscovered treasures. Replace these with what each person and faction believes: with a source, a confidence, the date it was learned, and evidence that contradicts it. Unknown things stay unknown until someone sees, investigates or is told.

**Where the truth is still read** (found by the simulation agent; there may be more):

| Where | What it reads | What it should read |
|---|---|---|
| `intel.ts` `believed()` | With no evidence at all, a "rumour" that is the **true** power blurred (`truePowerOf`) | Nothing known: the faction knows it does not know |
| `intel.ts` `observeOthers()` | Each year, every faction's power and wealth as **truth plus noise**, the noise set by how well it sees the land | What was seen (a muster, a battle, people passing), heard (news) or recorded, each with its source and date |
| `factions.ts` `situation()` (prizes), `options()` (land to take), peace terms (`countyValue`) | The **true** fertility and minerals of other factions' counties | What the faction knows of that land (`knowledgeOf` already measures how well it knows each county) |
| `life.ts` `marriages()` (`powers`, `matchScore`) | The **true** power of each faction, to weigh a match | The faction's belief about the other house |
| `wants.ts` `fearsOf()` (enemy, via `grudges.ts`) | **Everyone** who holds a grudge against a person, even an inherited one (`life.ts`, a child takes on a parent's grudge) the person never learned of | Grudges the person has reason to know of: those they wronged in person, those who told them, those news named |
| `journeys.ts` `hearsOf()`, `treasures.ts` | Whether a faction hears of a lying treasure, from how well it knows the land, not from anyone finding it | A treasure is known once someone sees it, finds a sign of it, or hears of it |

**What "done" means:** each row reads a belief, and a belief exists only because of evidence. A test for each: hide the evidence and the decision changes; show it and the decision follows. Measure with `npm run rivals`, `npm run heights` and `npm run equilibrium` before and after, and say what changed and why.

**Build the store once.** Faction beliefs (`f.intel`) and the news items (`w.news`) are already two partial stores. The owner asks for one shape: subject, what is believed, source, confidence, when, and what contradicts it. It must hold beliefs about **people** too, not only factions (see §5).

## 2. Fix 2: things are seen when they happen

**The owner:** the news pass reads events later, with people where they are now. Someone who came after a rise in rank becomes a witness; someone who saw it and left is missed. Take down who was there, where, and what could be seen at the moment it happens. Rumours may spread later, but what was seen must be what was there. A report tells what the witness perceived, not what the chronicle knows.

This is your own lane (`src/sim/news/`). One help from the simulation side: every event goes through `record()` in `src/sim/chronicle.ts` at the moment it happens. You may change `chronicle.ts` to take down witnesses and what they could see there (shared file, §4), or ask for a hook and the simulation agent adds it.

**What "done" means:** a test where someone arrives the tick after a rise in rank and is not a witness, and someone who saw it and left is. A report about an event carries what the witness saw (for example, a rank as `impressionOf` gave it then), not the chronicle's text.

## 3. Fix 3: actions take time, need means and cost something real

**The owner:** some mechanics skip physical or economic limits. One universal life of an action: weigh it, check what it needs, set aside the means, do it, let it be interrupted, settle it, and let it have consequences. Means come from somewhere and go somewhere, and have an owner. Actions respect time, distance, who is free and what was promised. Fix these before planning and the economy grow on top.

**Where the shortcuts are** (found by the simulation agent):

| Where | The shortcut | What it should be |
|---|---|---|
| `src/rules/skill.ts` `rises in rank()` | `the fee` takes the faction's wealth **before** `wantsToTry()`; a trained person who then declines has spent them for nothing | Reserve the trial fee, spend it only on the attempt |
| `conflict.ts` `allyPower()` | An ally's strength is added to a defence **without anyone marching**: no decision, no distance, no time | The ally is asked, its council decides (the simulation agent offers the decision, §5), and its people march; they arrive or not |
| `economy.ts` (work) | Trained people who work earn wealth **from no one**: "work is as plentiful as the common people there" | Pay comes from someone: the county's common people (grain or wealth they have) or an employer |
| `economy.ts` (escort) | Companies earn escort pay **from no one** | Pay from whoever hires them (until there are employers, the common people of the counties they guard) |
| `factions.ts` `recruit()`, `life.ts` `wanderers()` | New people appear from nowhere | Worth checking: should recruits come from a county's common people (who then are fewer)? Ask the owner if it is a question of the world's rules |

**The action itself** should live in a new module (`src/sim/actions/`): who acts, on whom, what it needs, what it has set aside, how long it takes (in tick), what can interrupt it, and how it ends. Journeys (`journeys.ts`) and seclusion are already actions in all but name; they are good first users.

**What "done" means:** a test for each row (declining keeps the wealth; an ally too far away arrives too late; work in a county with no common people pays nothing). Stones in the world are conserved except where something real makes or ends them (a vein's yield, common people' produce, upkeep spent), and a test checks it over a long run.

## 4. Your lane for this work, and how we share files

| | Files |
|---|---|
| **Yours alone** | `src/sim/actions/**`, `src/sim/knowing/**` (or put the belief store in `src/sim/news/`, as you prefer), `tests/fixes/**`, `tools/fixes/**`, `docs/fixes-notes.md`, scripts `fixes:*` in `package.json`, your entries in `tools/experiments.json` |
| **Lent to you while the fixes last** (the simulation agent stays out) | `src/sim/intel.ts`, `src/sim/economy.ts`, `src/sim/conflict.ts`, `src/sim/treasures.ts` |
| **Shared** (both may change them) | `src/sim/factions.ts`, `src/rules/skill.ts`, `src/sim/life.ts`, `src/sim/wants.ts`, `src/sim/journeys.ts`, `src/sim/chronicle.ts`, `src/sim/types.ts`, `src/sim/step.ts`, `data/tuning/sim.json`, `data/content/chronicle.json`, `tools/engine/golden.json` (re-recorded by script) |

**How we share:**
1. Before you change a function in a shared file, name it in `docs/fixes-notes.md` under "Functions I am changing". The simulation agent does the same for the additions in `docs/14-relationships.md` and `docs/15-minds.md` (§7 of each). Neither changes a function the other has named.
2. Merge `claude/determined-brown-5r5rzq` before you start and before every push; keep commits small.
3. A fix changes the world on purpose: re-record the golden hashes with `npm run engine:golden -- --update`, never by hand, and say so in the commit.
4. Every number in `data/tuning/sim.json` with a label, a range and a status, as always. Integer math, randomness only through `src/sim/util.ts`, stable ordering.
5. `npm test` stays green; don't loosen anyone's tests. `tests/sim-speed.test.ts` checks that people join factions only through `setFaction`, start journeys only in `setOut` and gain memories only through `remember`: keep to that, or change the index with the code.

## 5. Where the fixes meet the additions

| Fix | Addition | What each needs from the other |
|---|---|---|
| 1 (beliefs) | Minds (`15`) | A mind keeps a **model of other people**: what it believes of their temperament, aims and strength, from what it saw them do. It should live in your store: subject a person, with source, confidence, date and contradictions. Please make the store take people as subjects |
| 1 (beliefs) | Relationships (`14`) | A **secret** is a belief few hold. The relationships work needs to ask "who knows this?" of the store |
| 2 (witnesses) | Relationships (`14`) | What a person saw done (a betrayal, a rescue, a humiliation in public) changes how they feel about who did it. The relationships work will read your witnesses, taken down at the moment |
| 3 (actions) | Minds (`15`) | A **plan** is a chain of actions with conditions and fallbacks. Plans will be made of your actions. Please let other modules add kinds of action, and let an action report when it is interrupted and why |
| 3 (actions) | Relationships (`14`) | A gift, a favour, an invitation, taking a disciple: these are actions, and a gift moves wealth from one owner to another through your accounting |
| 3 (allies) | Relationships (`14`) | Whether an ally comes is a decision of its council, weighed by its ties and debts to the one who calls. The simulation agent will offer `answersCall(w, T, ally, caller, against)`; until it exists, decide by the ally's relation and leave a note |

**A suggested order:** Fix 2 first (your own lane, nothing shared), then Fix 3 (the action and the accounts; plans need them), then Fix 1 (the largest; the minds work will read its store).

## 6. Decisions and open questions for the owner

| # | Question | Suggestion |
|---|---|---|
| 1 | Should recruits and wanderers come out of the common people of a county (who are then fewer), rather than appear? | Yes, if common numbers matter to the economy |
| 2 | When a faction knows nothing of another, should its council still fear it a little (it does today for unseen experts, by prudence)? | Yes: not knowing is a reason for caution, by temperament |
