# 08: Brief for the News Agent

> **Status:** Draft 1. Written by the simulation side for the second simulation agent. The owner approves changes.
> **Read first:** `00-north-star.md` (the goal; §2, the world is a mystery to the player), `AGENTS.md` (your lane and its rules), this brief, then `06-people.md` §3.2 and §4, and `03-world-laws.md` §6 (knowledge comes from evidence).
> **Your notes, design and requests:** `docs/news-notes.md` (create it). The simulation agent answers there.

---

## 0. The job in one paragraph

Today the chronicle is the truth, and no one in particular sees it. A battle, a rise in rank, a duel at the heights or a stranger passing through is known to the code, not to the people of the world. The only exception is plots: a devoted member who sees plotters meet may tell the leader (`src/sim/reports.ts`). Your job is **who sees what happens, what they make of it, and how word of it travels**: the mystery from the inside (`06` §4). It includes what one person can tell of another's strength, and the owner's answer on hiding it. Later it includes the names people give to what someone has become (marks, `06` §3.2). You build the evidence; the simulation agent's people decide what to do with it.

## 1. Who does what

| Part | Who builds it |
|---|---|
| **Being seen:** who witnesses each event, and what they can tell | You |
| **Telling and spreading:** witnesses tell their leader; news travels to neighbours, allies and kin, losing certainty and sometimes changing | You |
| **Impressions of a person:** a rank up to one above one's own, "far beyond me" beyond that; hidden strength and perception | You |
| **Marks:** names for what someone has become, known to those who know them | You, after the rest |
| **Wants and fears, journeys, approaches** (gifts, invitations) | The simulation agent. Fears and approaches will read what you build |
| **Councils acting on news** (for example, a rival's expert known to be in seclusion becomes an opening) | The simulation agent switches its councils over to your functions once you offer them and the change is measured |

## 2. What already exists

| Thing | Where | What it is |
|---|---|---|
| The chronicle | `w.chronicle`, `src/sim/chronicle.ts` | Every event: year, term, kind, people, factions, county, notability (1 local, 2 regional, 3 great), rendered text. **The truth.** Your raw material |
| Where people are | `p.county` | Where each person lives. No one travels yet; journeys will move people (§6) |
| Reports | `src/sim/reports.ts`, `f.heard` | What a leader has been told of plots, and by whom, for 10 years. Call `hear()` if you need to; its text templates are `report.*` in `data/content/chronicle.json` (ask for new ones) |
| Beliefs about other factions | `src/sim/intel.ts` | Each faction's estimate of others' strength and wealth, from watching, nearness, battles. A rival's greatest trained person was once assumed known to all ("famous"); since N4 it is known only from your sightings and news, or from a battle (`expertOf`) |
| What a faction knows of the map | `src/sim/projection.ts` | Watched, known, rumoured counties; omens (rises in rank and deaths at the heights, battles) |
| Seclusion | `src/sim/seclusion.ts`, `p.secluded` | Who has withdrawn and why. Today their household knows; no one else does |
| Temperament and memories | `p.personality`, `p.nature`, `p.memories` (`06` §3.1) | Who someone is and what they hold against whom. Guile, prudence and pride are natural inputs to telling, hiding and believing |
| Treasures and seats | `src/sim/treasures.ts` | Rare treasures appear with an omen; experts seek them |

## 3. What to build, in order

Each step gets a test, a measurement script, a section in your notes and a commit.

| Step | What | Done when |
|---|---|---|
| **N1. Witnesses** | For each event of the year, who saw it: the people in that county, those who took part, and for great events (notability 3, omens) people further away. What each can tell depends on who they are (§4) | A script shows, by kind and notability, how many events anyone saw, who saw them, and how many went unseen |
| **N2. Telling and rumour** | Witnesses tell their leader (or not: loyalty, guile, opinion of the leader, as plots do in `05` §5.6). From a leader, news spreads to allies, in-laws and neighbours, a step at a time, with certainty falling at each step and, sometimes, a detail changed: a wrong rank, a wrong county, a wrong name | A script shows how far and how fast news of each kind travels, and how often it arrives wrong. Every faction, the player's included, can list what it has heard and from whom |
| **N3. Impressions** | What one person can tell of another: the rank up to one above their own, "far beyond me" beyond that; the name only if known before or told. Hidden strength and perception (§5) | A function returns one person's impression of another. A test shows the weak cannot see the strong's rank, and that a strong perceiver catches glimpses of hidden strength |
| **N4. Feeding beliefs** | Offer functions the councils can use in place of what `intel.ts` assumes today: whether a rival's greatest trained person is known, and whether they are away or withdrawn. Write the request in your notes; the simulation agent switches over and measures | The simulation agent has switched, and `npm run equilibrium` stays alive |
| **N5. Marks** | Names for what someone has become, from temperament, memories and history (`06` §3.2, option B): "vengeful" is a heavy grudge and high ruthlessness. Known only to those who know the person | A script lists the commonest marks by rank and age, and how many people know each person's marks |

## 4. The rules you work under

The north-star checks hold for every line (`CLAUDE.md`):
- **A mechanism, not a special case.** "Order elders always hear everything" is a script. "Whoever is in the county sees it, as far as their rank lets them" is a rule.
- **From individuals.** A faction hears what its people saw and chose to tell. No faction knows anything by being a faction.
- **Beliefs, not truth.** What anyone acts on is what they saw or were told. Rumours may be wrong; people act on them anyway.
- **The player is not special.** The player's faction hears exactly what any faction in its place would.
- **Measure it.** Numbers in your notes come from your scripts; say which one.

And the shared rules (`AGENTS.md`): integer math only; randomness only through `rand`/`cursor` in `src/sim/util.ts`, with stream names starting `NEWS/`; stable ordering; every balance number in `data/tuning/news.json` with a label, a range and a status (`placeholder` until checked); no AI calls (the AI only voices dialogue, and that is not built); no new dependencies.

**Budget.** `npm run world -- "Crimson Winter" 300` takes about 4.7 s. Your part may add a tenth at most. Old news must be forgotten (pruned), so the state does not grow without end.

**Text.** Rumour and report texts are fixed templates in `data/content/news.json`, written plainly. No invented lore: no new places, orders, titles or cosmology. If a template needs a word the world does not have, ask the owner.

## 5. The owner's answers that bind you

| Question | Owner's answer |
|---|---|
| Can the strong hide their strength from the weaker? | "Yes, but if a trained person has very strong perception, he'll catch glimpses of it" |
| What may the player know? | Only what their people saw or were told (`00` §2). The world is a mystery to them |
| Traits | Predispositions rolled at birth; experience does the heavy lifting (`06` §3.1, built) |

**Not decided, ask the owner before you build on it:** what perception is made of (rank, a hidden gift like comprehension, an art, or something else); who hides their strength and when (always, by temperament, or only when they choose to); how wrong rumours may be; how fast news travels. Write the questions in your notes with your recommendation, and keep working with a placeholder in the meantime.

## 6. Where your work meets the simulation agent's

| Point | Today | Later |
|---|---|---|
| **Hook** | `src/sim/step.ts` calls `newsYear(w, T)` once a year, at its last tick, after everything else in the year | Ask if you need another point in the year |
| **State** | Everything you keep lives under `w.news` (`NewsState` in `src/sim/news/types.ts`, yours) | |
| **Hash** | `newsDigest(w)` is added to the yearly state hash. Put in it whatever you keep in `w.news` | |
| **Tuning** | `data/tuning/news.json`, read into `T` with ids prefixed `news.` (so `perception.base` is `t(T, 'news.perception.base')`). The dashboard can override it like any other file | |
| **Journeys** | No one travels yet | The simulation agent will add journeys: a traveller's `p.county` will change as they pass through, with a record of the journey on the person. Strangers in a county are then yours to notice |
| **Fears and approaches** | Not built | They will call your impression and rumour functions: "a stranger far beyond me passed through", "who is that expert?" |
| **The player's view** | `src/sim/projection.ts` shows the map | Done: `MapProjection.heard` lists what the viewer's faction heard in the last 3 years, newest first, at most 40 items (`projection.heardYears`, `projection.heardMax`) |

**Need a change outside your lane** (a hook, a field on a person, a new chronicle kind, a template)? Write it in `docs/news-notes.md` under "Requests to the simulation side", say why, and keep working without it.

## 7. Decisions and open questions for the owner

| # | Question | Recommendation |
|---|---|---|
| 1 | Is this split right: the second agent builds news, impressions and marks, while the simulation agent builds wants, fears, journeys and approaches? | Yes: the two meet at a few functions, and each can be measured alone |
| 2 | What is perception made of? (§5) | The news agent asks, with options, in its notes |
