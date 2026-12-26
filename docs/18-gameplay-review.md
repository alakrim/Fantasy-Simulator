# 18. Why the world feels flat, and what to do about it

> **Status:** Review, 26 Dec. The owner said the game "seems flat. I can almost see the script behind characters, I cannot see someone grow, send them away to a school, the map is also boring to look at since nothing happens, no decent texts (heavily repetitive)". Two reviewers went through the newest game build (the family game the core came from, commit c577f0f, 22 Dec) and debated in two rounds. Reviewer A spoke for the player: screens, text, map. Reviewer B spoke for the simulation: minds and mechanisms. Each checked the other's numbers. Numbers are from the game's own scripts (`lives`, `bonds`, `masters`, `temper`, `wants`, `leaders`) and from the reviewers' throwaway scripts, run on 5–6 seeds. The mechanisms are the core's, so the fixes apply here too. Each idea says whether it belongs in the core, a ruleset or content, or the screens. 26 Dec: items 1 and 3 are built, as the line engine (`docs/19`): code names on screen went from 16% to 0%, and distinct lines from 76% to 93% (`npm run text`).

## 1. What we found

Both reviewers confirmed each of these.

| Symptom | Measured | Where it comes from |
|---|---|---|
| A third of what the player reads is broken | 299 of 954 heard lines (31%) show internal codes, e.g. "Ember Valley (peace.county) in Yuechang Marsh" | The fallback `"{who} ({kind}) in {county}"` in `data/content/news.json`, reached at `src/sim/news/witness.ts` ~311 |
| Text repeats | 87 chronicle kinds, **one sentence each**. 6 templates are 64% of 44,190 lines. Ten news shapes are 35–49% of lines. "Fighting involving F in C" alone is 36% for one seed | `data/content/chronicle.json`; no variants, no grouping |
| The player reads about strangers | 4–7% of heard lines concern the player's house | No ranking by tie to us |
| Everyone sounds alike | 30 of 30 members answer "I am of the X rank, belonging to Y. What weighs on my mind most is Z.", all in a warm tone | Voice frames do not vary by person |
| The council is a non-decision | The house keeps to itself in 87% of councils, the same course as last year in 89%. Inverting every elder's temperament changes the result in only 35% | A −1000 wall on attacks below `decision.acceptRatio`; few courses; it stops the clock every year anyway |
| Opposite people live the same life | Top vs bottom quarter of each trait: rank at death 2.2 vs 2.2; violent death within 4 points (`lives`) | Wants are computed (8 wants, 4 fears) but only journeys and schemes read them |
| Few life shapes, cut short | Mean 3.3 recorded events a life. **28% of lives are exactly "married, died in battle"**. 56% die by violence, 2% of age | War is very deadly; little else happens to a person |
| Nobody has enemies | 0.0 rival pairs and 0.0 enemy pairs per 100 people; 88% of acquaintances warm (`bonds`). 0 of 447 adults have revenge as top want | See §2: grudges are stored but never acted on |
| Marriage is the head's lookup | The score is roots, rank, age, house relation, wealth and the **head's** pride and ambition. The couple's own feelings, bonds and wants are not inputs (`life.ts matchScore`) | Too-narrow inputs |
| Nobody can be sent anywhere | The head's orders: council course, heir, mortal kin, next treasure. Acts: gift, favour, call in, apologise, marriage, sworn kin, speak against. No "go", "study", "teach". Masters pair only inside one faction and county (`masters.ts:196`; the tie ends when factions differ, `:167`) | Missing verbs and a missing rule for living in one house while belonging to another |
| Growth is invisible | Following one man from 9 to 45, the screens showed two lines about him: "married" and "fell in battle". Members over 30 hold 1.6 memories each. Discipleships are recorded only if the master is rank 4+ (`masters.ts:155`), oaths only if both are 3+ (`:228`) | Little is recorded, and less is shown |
| The map is still | Years 101 and 140 look almost the same. 0 travellers drawn in 1,992 samples. No journey by a member of the player's house in 5 seeds × 40 years. About one county changes hands a year. No famine, flood, plague, building or founding exists in the simulation | Places hold almost no state that can change |

What already works, and should be built on: the leader's temperament changes a faction a lot (`leaders`: hawkish 77 wars, dovish 19), temperament really drifts with experience (`temper`), and beliefs come from evidence.

## 2. Why: three layers

1. **Broken or thin presentation.** Codes on screen, one sentence per kind, no grouping, no ranking by what the player cares about, no life history. Cheap to fix, and it must come first.
2. **Machinery that exists but is not wired.** These are the most surprising findings:
   - Wants are computed every year and drive almost nothing.
   - Grudges are stored and then dropped. When someone falls in battle, their kin get a `killed_kin` memory (`life.ts:82`, weight `memory.killedKin`), passed to children at half strength. But the "killer" is always the enemy's strongest fighter (`conflict.ts:209`), and the memory never becomes an enemy bond, a revenge want or an act. So 56% violent death produces 0.0 enemies.
   - Temperament drift and minds are real but never shown.
   - Rivalry from contests happens (46 contests, 28 rivals) and then fades.
3. **Missing mechanisms.** There is no person-level chooser: people don't take on things. There are no verbs for the head over people, no way to survive a lost battle (flight, yielding, capture), and no county state that can change (works, harvests, sickness, migration).

The two reviewers disagreed on order. A wanted to show more first; B wanted behaviour to change first, since "a better screen alone has little to show". Both are right about part of it, so the plan below interleaves them. Fix what is broken. Then wire what exists, which is both visible and behavioural. Then add new mechanisms.

## 3. The list

Size: S = days, M = a week or two, L = several weeks. Kind: **P** presentation only, **W** wiring existing machinery, **N** new mechanism.

### Tier 0: fix what is broken (both reviewers' first step)

| # | Change | Kind | Size | Where |
|---|---|---|---|---|
| 1 | **Built.** A real observation line for every event kind, and a test that fails on any kind without one. Drop the doubled county and the per-line percentage | P | S | content + core test |
| 2 | Group news by parties and place ("the war at Lanqing: three fights, two dead, one of them Su Chun's brother"). Rank it by tie to our people | P | M | screens |
| 3 | **Built for the news** (`docs/19`). 4–8 variants per chronicle kind, picked by event id. Add clauses only when true and known: who they are to us, "the third raid this winter" (counted from what the house heard, not from truth) | P | M | core renderer + content |
| 4 | The council stops the clock only when something changed: new courses, an elder switched, grave news. Otherwise it gets one line | P | S | screens, `moments.json` |
| 5 | Record discipleships, oaths and rank-ups at every rank, not only the high ones, so lives have events | W | S | core (`masters.ts:155`, `:228`) |

### Tier 1: wire what exists (visible and behavioural)

| # | Change | Kind | Size | Where |
|---|---|---|---|---|
| 6 | **Grudges that act.** A `killed_kin` memory above a weight becomes cold feeling toward the killer and their house, and feeds the revenge want. Name the real killer when one is known; otherwise the grudge falls on the house. Inherited grudges then make feuds that span generations | W | S | core |
| 7 | **Contests leave lasting rivals.** When two people reach for one scarce thing (a teacher's place, a post, a spouse, a seat, a treasure), the loser remembers, scaled by pride. This generalises `contended()` | W | S | core |
| 8 | **The couple has a say.** Each one's feeling, bonds and wants enter the match. Either may refuse, run off, or accept and resent. The head's judgement stays as one voice | W | S | core |
| 9 | **A life record.** What our people witnessed or were told about each member, kept after death: a timeline with progress toward the next rank, pace against age-mates, and what holds them back ("no one to teach her", "an old wound"), as their head or master judges it. Plus "the year in the house" as one card | N (record) + P | M | core view + screens |
| 10 | **Ask an elder to teach someone.** The first verb about a person. The elder accepts by the willingness masters already use, with weight for feeling toward the head, and a refusal is remembered. Any head can ask | N (small) | S | core + screens |

### Tier 2: new mechanisms (the owner's "grow" and "school")

| # | Change | Kind | Size | Where |
|---|---|---|---|---|
| 11 | **Undertakings, first slice.** Once a year a grown person may take on one thing that lasts months or years, scored by wants, temperament, bonds and beliefs: study in-house, earn, go and look (journeys). Each records its cause. Add "seek a teacher elsewhere" and "settle a grudge" once 6, 7 and 13 exist. Check the cost with `smoothness` | N | L | core |
| 12 | **Lodge and study with another house.** Fee and years. The host's head and council accept on standing, the fee and what they perceive of the youth. Masters, belief and bonds then work across houses. Return is the youth's own choice, weighing ties here and there: they may come back changed, married, loyal to the other side, or not at all. No "school" type: a house that often says yes simply becomes one | N | L | core; terms in ruleset |
| 13 | **Flight, yielding and capture in battle.** By the victor's ruthlessness and the loser's temperament. Captives are ransomed, executed, married in or turned. People survive long enough to grow and to hate. Rerun `equilibrium` | N | M | core |
| 14 | **Members ask the head.** The rule: I want X, I lack Y, I believe the head holds Y. After a refusal I wait until something changes, then ask again, resent or act elsewhere. Without that last part it repeats: the same top want 96% of years. Other houses' heads answer the same asks. The verb `askFavour` already exists | N | M | core + screens |
| 15 | **Elders give the deciding reason:** what separates this course from the next, tied to something that happened ("my son died at Wujin"), read through `mindRead`. If nothing separates them, the elder says nothing. The largest score term alone would say "prudence" 89% of the time | N | M | core + voice |

### Tier 3: the world and the map

| # | Change | Kind | Size | Where |
|---|---|---|---|---|
| 16 | Map marks from heard news (battle, mourning, a rise), faint when unsure, fading over two years, tap to read. Travellers and those in seclusion drawn | P | S–M | map |
| 17 | Works on land: roads, dykes, markets, halls, forts, tombs. Built by councils and people, they last, decay or are ruined, and change economy and travel | N | M | core; kinds in content |
| 18 | County conditions: people, stores, unrest, damage, sickness as integers. Famine from a bad harvest on thin stores; sickness from crowding, spreading along roads; migration; villages growing or emptying. Hazard kinds in the ruleset | N | L | core + ruleset |
| 19 | Crafts beside the power ladder, grown by practice and teaching. A weak fighter can be the best healer in the county. The list is content | N | M | core + content |
| 20 | Lineages of teaching: a master passes on crafts, a signature art and a leaning, so schools of thought appear, named after whoever started them | N | M | core |
| 21 | Childhood, 6 to 16, in someone's care: a parent, a master, or another house as ward or hostage. Each year leaves one experience from what really happened around the child | N | M | core |

## 4. My own additions

| # | Idea | Why |
|---|---|---|
| O1 | **A flatness gate:** one script (`npm run flatness`) printing rival and enemy pairs per 100 people, the temperament effect on lives, the share held by the top 10 life shapes, the share of text lines that are distinct or show codes, county changes per decade, and how often inverting a council's temperaments changes its course. Every change above is judged by it | The repo's rule is "measure, don't assert". This turns the owner's "flat" into numbers we can watch fall |
| O2 | **Fewer deaths, lasting marks.** A wound, a lost hand, a broken pride: visible on a person, shaping their choices and what others say of them | 56% violent deaths at rank 2 leaves no one to watch grow. Marks make a life legible |
| O3 | **Places that remember.** An event heavy enough, by deaths and by how far the news went, gives its place a name that spreads as news: "the field where the Xu fell". Ruins and graves stay on the map | The map gains history from conditions, not scripts. Names come from a content grammar |
| O4 | **Revelations.** A moment when a strong belief of the house flips: the expert we feared died ten years ago, or a rumour was false | "Beliefs, not truth" is the core's best idea, and the player never feels it. The machinery exists |
| O5 | **Coming of age as a turning point.** At adulthood the youth leans to a path from temperament, wants and what they saw growing up. The head may push (an ask), and the youth may resent it | Gives the player a person to follow, and a reason to send them away (12) |
| O6 | **Ancestors who are cited.** Speech and the chronicle mention the dead who matter to the speaker ("as my grandmother did at Lanqing"), from inherited memories | The dead fade today; a house needs a past |
| O7 | **Speech by person.** Voice frames keyed to temperament band, feeling toward the asker, and one shared memory | 30 of 30 alike today |

## 5. Guards every item must keep

- A cause recorded on an event is truth. The player gets it only through a witness, a teller or a reading (`docs/03` §6). This applies to 3, 9, 14 and 15.
- Memories are private: a life record needs a witness or a teller for each entry.
- No kind is named: no "school", no "rival type". A house that teaches is a house whose members chose to teach.
- Anything the player's head can do, any head can do (10, 12, 14).
- Changes to war (13, O2) move the balance: rerun `equilibrium`, `heights` and `leaders`.

## 6. Questions for the owner

| # | Question | Suggestion |
|---|---|---|
| Q1 | Order: show more first (A), or change behaviour first (B)? | Tier 0, then tier 1, which does both |
| Q2 | How deadly should war be? Today 56% die by violence, 2% of age | Much less deadly, with capture and wounds (13, O2) |
| Q3 | May a member refuse to be sent away or to marry? | Yes, by temperament and feeling, at a cost to them |
| Q4 | Where should this be built: in the family game, in this core, or both? The core was cut from the 16 Dec build, and the game has moved 15 commits since (head, moments, minds, acts). The two will drift | Pick one home for shared mechanisms. Port the 15 commits into the core first if it is the home |
