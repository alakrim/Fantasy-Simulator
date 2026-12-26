# 14. Relationships: what people feel for each other, and what they owe

> **Status:** Design and build, 14 Dec. **B1 built** (§4.1): bonds are kept and read. **B2 built** (§4.2): stewards, heirs, votes, devotion, plots and whispers each read the feeling that fits them, and `opinion` is a summary of the six feelings. **B3 built** (§4.3): masters and disciples, sworn kin, and rivals from contests (`npm run masters`). Worlds change from year 1 at each step, so the golden hashes were re-recorded each time. The owner's addition 2: "Replace the single opinion score with multidimensional, directional relationships… friendships, mentorships, rivalries, favours, debts, promises… Characters should develop relationships independently of faction membership. Dialogue must become consequential." The simulation agent builds it; the three fixes go to the other agent (`docs/13-fixes-brief.md`). Build steps are in §4, each with its measurement. Numbers come from `npm run bonds` and the scripts named. **Kept for the core (Dec 2026):** the measurements in §4.1–4.2 were made in the project this core came from, under its own rules; re-run `npm run bonds` for this core's. §4.3 is re-measured.

## 1. What there is today

| What | How it works | What is wrong with it |
|---|---|---|
| `opinion(w, a, b)` (`factions.ts`) | One number: kinship (spouse 50, parent 40, sibling 25), same faction 10, likeness of temperament (up to 20), the sum of `a`'s memories of `b`, and, toward a leader, renown, provision, legitimacy and dissent | Trust, liking, fear and grievance are one number. A leader can be loved and distrusted, feared and resented; today that cannot be said |
| Memories (`life.ts` `remember`) | Episodes with a signed weight, fading 2 a year, at most 24 kept | Almost all are grievances (betrayed, humiliated, robbed, turned out, kin killed). Nothing good is remembered except being told of a plot |
| Who reads `opinion` | Elections, the heir, stewards, devotion, plots and whispers, desertion, seat consent, the bond want, the news (witnesses) and the voice | Each of these asks a different question: a steward needs trust, a plot feeds on resentment, an heir is loved, an election is won by respect |
| Friends, masters, debts | None. Two people who lived side by side for eighty years feel what two strangers of like temperament feel | No friendships, no rivalries, no masters and disciples, no favours, no promises |

## 2. The idea

What `a` feels for `b` is **directional** and has **several sides**. It comes from three places:

1. **What happened between them** (episodes: the memories that exist now, and new kinds). Each kind of episode moves certain feelings: a betrayal destroys trust and leaves resentment; a rescue leaves gratitude, trust and warmth.
2. **Living alongside each other** (acquaintance): years in the same house, the same county, the same order. Warmth grows between those whose temperaments fit and cools between those whose do not; trust grows with time and no betrayal. Apart, it fades.
3. **What `a` sees of `b`** (standing): respect for strength and a rising name, fear of someone stronger and known to be ruthless.

Temperament shapes how each lands: the proud resent a humiliation more, the loyal feel gratitude more, the prudent fear more, the guileful trust less. Nothing is true because of a type.

## 3. The mechanisms

### 3.1 Feelings

| Feeling | Range | Comes from |
|---|---|---|
| Affection | -100..100 | Kinship, marriage, acquaintance (temperaments that fit), rescues and help; dislike when they do not fit; turned out, kin killed |
| Trust | -100..100 | Kinship, time together without betrayal, help kept; betrayal, conspiracy, broken promises |
| Respect | -100..100 | Their strength as `a` knows it, their name (renown), what they did (won against `a`, saved `a`) |
| Fear | 0..100 | Their strength above `a`'s and their known ruthlessness; having been beaten or hurt by them |
| Resentment | 0..100 | Grievances: the memories with negative weight, each kind to its own extent |
| Gratitude | 0..100 | Debts of the heart: saved, helped, taken in |

**Loyalty** is not a stored feeling: it is what a person gives someone they follow, read from the others and their temperament (`loyaltyTo`).

**Storage stays small.** Episodes are the memories already kept (capped at 24, fading). Acquaintance is a short list per person (`p.bonds`, at most a dozen, the weakest dropped). Respect and fear are read when needed from what `a` knows now. A world of 900 living people keeps a few thousand small records.

### 3.2 Ties

| Tie | Stored? | How it forms | What it does |
|---|---|---|---|
| Kin, spouse | Already | Birth, marriage | Warmth and trust from the start |
| Friend | No: read from feelings | Affection and trust both high, both ways | Helps, takes their side, will not plot against them |
| Rival | No: read from feelings | Respect and resentment both high, near in strength | Competes; may fight over a treasure or a seat |
| Enemy | No: read from feelings | Resentment high | Revenge (already a want) |
| Master and disciple | Yes (`p.master`) | An elder of a order or family takes a young member who is not yet taught by anyone, if they get on | The master's experience passes to the disciple (beliefs, `src/sim/laws.ts` `absorb`); gratitude and loyalty; to betray one's master is the worst betrayal |
| Sworn kin | Yes (`p.sworn`) | Two who are friends a long time, both loyal by temperament, swear | They count as kin: revenge for each other, aid when called |

### 3.3 What is owed

A **debt** is kept by the one who owes: to whom, why (a life saved, taken in when alone, a favour granted, a promise made), how much, since when. It is paid when the creditor calls it in and the debtor answers, or when the debtor acts for the creditor of their own accord (a vote, aid in a fight). It is **broken** when called and refused, or when the debtor acts against the creditor. A broken debt costs trust with the creditor, and with everyone who hears of it (the news layer spreads it): a name for keeping faith, or for not.

### 3.4 What reads them

| Decision | Today | With feelings |
|---|---|---|
| Choosing stewards | Opinion + rank | Trust, a little affection, less resentment; + rank (B2) |
| Naming an heir | Opinion + rank + youth | Affection, trust, a little respect, less resentment; + rank + youth (B2) |
| Voting in an election | Opinion of the candidate | Affection, trust, respect and gratitude, half each, less resentment; + rank (B2) |
| Devotion to a leader | Opinion ≥ 100 | Loyalty to them ≥ 100 (B2) |
| Joining a plot | Opinion of plotter vs leader | Affection and trust for the plotter, less resentment of them, against loyalty to the leader (B2) |
| Telling the leader of a plot | Opinion of leader vs plotter | Loyalty to the leader vs affection and trust for the plotter (B2) |
| Deserting | Opinion of the head + dissent | Loyalty + dissent; ties elsewhere (a friend, a master, a spouse's house) give somewhere to go (later) |
| War on a faction | Kin there | Kin and friends there, and grudges against its people (later) |
| Answering an ally's call (fix 3) | No call at all today | The ally's council, weighed by the leaders' trust and debts (`answersCall`, B4) |

### 3.5 Acts between people

The same acts for anyone, the player included, decided by the simulation, worded by the voice layer: **ask a favour, call in a debt, offer help, ask to be taught, offer to teach, propose sworn kinship, warn, apologise.** Each has a deterministic answer from the target's feelings, temperament and debts, and each leaves a trace: a debt made, a debt paid, trust gained or lost, a memory. This is what makes talking consequential (`docs/09-voice-brief.md` question 4: "yes, later, as general rules in the simulation").

## 4. Build steps, each measured

| Step | What | Measured by |
|---|---|---|
| B1 | Feelings from episodes, kinship and acquaintance; `regard(w, a, b)`; `opinion` becomes a summary of it | `npm run bonds`: how feelings are spread; friends within and across factions; acquaintance over a lifetime |
| B2 | Decisions read the right feeling (§3.4) | `npm run standing`, `npm run succession`, `npm run equilibrium` before and after |
| B3 | Masters and disciples; sworn kin | `npm run bonds`: how many, what a master is worth to a disciple's climb |
| B4 | Debts and promises; calling them in; breaking them; `answersCall` | `npm run bonds`: debts made, paid and broken; allies who come |
| B5 | Acts between people, for the voice layer and the player | Tests: each act's answer follows from feelings and debts |

### 4.1 B1: what was built, and what it shows

- `src/sim/bonds.ts`: `regard(w, a, b)` gives the six feelings; `tie(w, a, b)` reads kin, friend, rival or enemy from both sides; `meet`, and the yearly pass `bondsYear`, split over four ticks (`BOND_TICKS` 4, 13, 22, 31), a quarter of the people on each.
- Each year everyone aged 10 or more who is at hand meets 2 people. 70% of meetings are with someone already known, **sought out by how warmly they are felt**: friends are seen most, the disliked hardly at all. 15% are with anyone in the county, of any house. The rest are with someone of one's own house in the county.
- A meeting adds `bond.fitBase` (6) warmth, less one for every 40 points of unlikeness in temperament (0..800), and 4 trust, less for the guileful. Both are capped at 60.
- An acquaintance not met fades by 4 a year, after the first year apart. It is kept as it was when they last met and faded when read, so nothing is done for it in the years between. At most 12 are kept; when there are more, the dead and the faded go first.
- Episodes: each kind of memory moves feelings by `bond.ep.<kind>.<feeling>` (percent of its weight). For example, a betrayal moves trust by -100%, affection by -60% and resentment by +100%.
- The proud resent more, the loyal are more grateful, the prudent fear more (`50 + trait` percent).

`npm run bonds` (4 seeds, 200 years; people alive at the end, aged 10 or more):

| Measure | Value |
|---|---|
| Acquaintances kept, per person | 3.2 |
| …warm / cold | 89% / 2% |
| …with someone of another house | 33% |
| Friend pairs (not kin), per 100 people | 19.3 |
| …of different houses | 42% |
| People with a friend outside kin | 34% |
| Enemy or rival pairs among acquaintances | none |

| Known for | Share | Mean warmth | Mean trust |
|---|---|---|---|
| under 5 years | 47% | 4.6 | 4.7 |
| 5 to 19 years | 36% | 23.9 | 21.4 |
| 20 years or more | 17% | 37.5 | 37.1 |

What members feel for their own leader (1735 members): affection 25, respect 17, fear 13, resentment 7, trust 2, gratitude 0.3 on average. Affection is the strongest feeling for 61%, respect for 30%, resentment for 7%.

**Cost.** The four ticks that carry it take about 1.9 ms more a year in all, about 10% of a year's work, about 0.5 ms on each (measured tick by tick, meetings on and off, taking turns, 2 seeds × 150 years; `npm run bonds` prints the same comparison). A single pass on one tick cost 3.3 ms there before it was split and made lighter.

What this says:

- **Seeking out those one likes matters most.** Before meetings were weighted by warmth, only 8% had a friend outside kin (3 seeds, 150 years). More meetings, or lower friend thresholds, raised it less than the weighting did. Two meetings a year, each worth half again as much, gave as many friendships as three, for a third less work.
- **Members barely trust their leader.** Few members ever spend time with the leader of a large house. That is honest, so B2 must not read devotion from personal trust alone: loyalty to a leader is given to the seat as well as the person.
- **Gratitude is almost nothing.** Nothing good is remembered yet, as §1 says. B2 adds the good episodes: taken in, guarded at a crossing, fought beside, provided for.
- **No rivals or enemies among acquaintances.** Rivals need resentment both ways between near equals, and grievances rarely fall between acquaintances. B3 brings rivals out of competition for the same seat, treasure or master.

### 4.2 B2: decisions read the right feeling

What was built (`src/sim/bonds.ts`, `factions.ts`, `wants.ts`):

- **`weigh(regard, use)`.** Each use weighs the six feelings its own way, by `bond.use.<use>.<feeling>` (percent). `feel(w, a, b, use)` is the same, read straight from the people.

| Use | Affection | Trust | Respect | Fear | Resentment | Gratitude | Read by |
|---|---|---|---|---|---|---|---|
| opinion | 100 | 50 | 50 | 0 | -100 | 100 | `opinion` (news, voice, seats, challenges), contempt |
| vote | 50 | 50 | 50 | 0 | -100 | 50 | `elect` |
| heir | 100 | 50 | 25 | 0 | -100 | 0 | `nameHeir` |
| steward | 25 | 100 | 0 | 0 | -100 | 0 | `appointStewards` |
| loyalty | 50 | 50 | 50 | 25 | -100 | 100 | `loyaltyTo` |
| confide | 100 | 100 | 0 | 0 | -100 | 0 | plots, whispers (what one feels for the plotter) |

- **`opinion` is now the summary.** For a person of middling temper, each kind of memory weighs in it as it did before (a test holds it within 3).
- **`loyaltyTo(a, leader)`** is the loyalty use, plus what `a` gives the seat itself: half of (loyal temper − half of ambition). Few members of a large house know its head; they are loyal, or not, to the head's place. Devotion, plots, whispers, telling of a plot and the bond want read it.
- **Good things are remembered.** Joining a house is remembered of the leader who took one in (`taken_in`, weight 30). A crossing guarded by a stronger housemate is remembered of the guard (`helped`, 20). A rising name is admired, and warmed to a little (half of it to affection). A head who does not sit by right is held cheaper, and liked a little less.
- **Contempt** reads the opinion summary without dissent, as before, so dissent cannot feed on itself.

Before and after (`npm run standing`, 8 seeds; each leader is given one record at year 30, counts over the next 20 years):

| | Great victories | As they are | Bitter defeats |
|---|---|---|---|
| Members devoted to the leader at once | 85% → 84% | 1% → 9% | 0% → 1% |
| Plots that struck with no whisper heard | 0 → 2 | 2 → 2 | 22 → 12 |
| Breakaways | 0 → 0 | 0 → 1 | 6 → 6 |
| Coups (failed) | 0 (0) → 2 (0) | 2 (0) → 1 (0) | 7 (8) → 4 (2) |
| Leaders still leading at the end | 71 of 117 → 69 of 116 | 74 → 70 | 63 → 66 |

`npm run bonds` (4 seeds, 200 years), loyalty to one's own leader:

| Members | Count | Mean loyalty | Devoted |
|---|---|---|---|
| Close kin of the leader | 75 | 72 | 23% |
| Others | 1120 | 39 | 1% |

`npm run succession` (12 seeds, 300 years), by custom:

| Custom | Factions | Changes of leader | New leader not the strongest | Schisms |
|---|---|---|---|---|
| strongest | 46 → 54 | 196 → 181 | 27% → 29% | 7 → 15 |
| heir | 16 → 24 | 50 → 86 | 56% → 50% | 5 → 13 |
| council | 19 → 12 | 42 → 31 | 60% → 90% | 9 → 2 |

`npm run equilibrium` (6 seeds, 200 years): no century stagnant, collapsed or under a hegemon, before or after. The largest faction's share in the second century: median 34% both times, at most 58% (48% before).

**Cost.** None to measure: a year takes 35.6 ms with 841 alive at the end, against 38.0 ms with 779 before (`npm run smoothness`, Crimson Winter, 300 years). `regard` is read where `opinion` was, and it is no dearer.

What this says:

- **Devotion is still won by victories,** and now by the person too. Close kin of the leader are devoted far more often than others (23% against 1%), because they are fond of them and trust them.
- **Defeats bring fewer coups.** Loyalty is partly given to the seat, so loyal members do not join a plot just because the leader lost. Plots that struck unheard fell from 22 to 12, and coups from 7 to 4. Breakaways stayed at 6.
- **Councils elect whom they like and trust.** The electors are already the strongest few. Among them, warmth and trust (up to 60 each, half counted) now outweigh a rank or two (10 a rank, plus 7.5 of respect). 28 of 31 council leaders were not the strongest of the electors, against 25 of 42 before. Few runs; question 4.
- **Members feel more respect and fear for their leader than before** (respect 17 → 22, fear 13 → 17, `npm run bonds`). The worlds now differ from year 1, and I have not traced this to one cause. Gratitude is still small (6.4 → 7.0): being taken in fades like any memory.

### 4.3 B3: masters and disciples, sworn kin, rivals

What was built (`src/sim/masters.ts`; a yearly pass on the same four ticks as meetings, a quarter of the people on each):

- **Who teaches.** Anyone of Adept or above (`master.minRank`) who is free (not on the road, not withdrawn) and teaches fewer than 3. Each year there is a 25% chance they look for a disciple. How much they wish to teach comes from temperament: loyal temper, zeal and pride count for it, ambition counts against it (time taken from their own climb), less 20 for each disciple they already have.
- **Whom.** A young one (8 to 30, gifted, at least a rank below) of the same house in the same county, or, for one with no house, a young one with no house (question 1). The master weighs what they feel for each (the `teach` weighing: affection, trust, less resentment) and the gift the young one has shown (`master.perGift` a step). They take the best if wish plus worth reaches 80. The young one accepts unless what they feel for the master (the `learn` weighing: respect, affection, trust, less resentment) is below 0.
- **What it gives.** While they are together the disciple trains 20% faster, and the master gives up 10% of their time for each disciple with them. When taken, the disciple takes in half of the master's evidence on each of the world's hidden laws (`03`). Each year after, they hear the master's answer again (weight 30). Gratitude grows each year they are taught (the `taught` memory, 6 a year up to 60), and they meet every year. At a trial, in the default ruleset, one's master (or a stronger housemate) stands guard if they are there, which adds to the chance (`skill.trial.guard`), and the one guarded remembers it.
- **How it ends.** The disciple catches up, one of them leaves the house or dies, or the master grows cold to them (warmth below -10) and sends them away; the one sent away resents it. Who taught them is kept (`master`).
- **Sworn kin.** Two who have known each other 10 years or more, who are friends both ways, and who are both of loyal temper (80 or more) may swear, 2% a year. They count as kin from then on: affection 30 and trust 30, grief and revenge for each other. At most 2 each.
- **Those closest.** At a death, sworn kin, the master teaching them and their disciples grieve, and remember whoever killed them, as kin do.
- **The worst betrayal.** A betrayal by one's own master, or by a disciple one teaches, weighs double (`master.betrayal`).
- **Contests.** An heir passed over for a weaker one who minds it (ambition above loyalty), and the runner-up of an election, remember the contest of each other, as does the winner (`rivalled`, weight 60: respect and resentment). Whether that makes them rivals, enemies or nothing is read from what each then feels. `tie` now reads rivals before enemies: two who both respect and resent each other are rivals, even if the grudge is heavy.

`npm run masters` (4 seeds, 200 years, the default skill ruleset):

| Measure | Value |
|---|---|
| Disciples taken | 2035 |
| …refused by the young one | 10 |
| Teaching ended: caught up / left the house / one died / sent away | 369 / 858 / 613 / 14 |
| The young (gifted, of an age to be taken) taught now | 31% |
| Those able to teach who teach now | 15% |
| Disciples per master now | 1.1 |
| Disciples who are close kin of their master | 34% |
| …of a master with no house | 55% |
| People with sworn kin | 1% |
| Contests (heir passed over, election lost) | 24 |
| …right after: rivals / enemies / kin / none | 20 / 1 / 1 / 2 |

What disciples feel for the master teaching them (181 pairs), on average: affection 69, trust 59, respect 29, gratitude 21, resentment 1.4.

| Gift depth | Ever taught: people, mean rank at 60 or more | Never taught |
|---|---|---|
| 1 | 206, 2.7 | 1002, 2.7 |
| 2 | 180, 3.1 | 373, 3.0 |
| 3 | 129, 3.3 | 160, 3.2 |
| 4 | 68, 3.5 | 66, 3.4 |
| 5+ | 49, 3.8 | 31, 3.5 |

What this says:

- **A master is worth a lot to the heart and little to the climb.** Disciples are fond of their masters and trust them, so masters gain votes, confidants and loyal juniors. Rank reached rises a little with a master, most for the deeply gifted. Teaching is more often cut short by a death or someone leaving than ended by the disciple catching up.
- **Sworn kin are rare** (1% of people), because loyal temper of 80 is asked of both.
- **Contests make rivals.** 20 of 24 were rivals right after.
- **Cost** is small: about 9 ms a year per 100 people alive, against 8.6 ms with no one teaching (noisy to about 10%).

## 5. What this is not

- Not a script for kinds of people ("disciples are loyal"). A disciple is loyal because they were taught, helped and grew fond, or is not.
- Not a hidden truth read by others: what `a` feels for `b` is `a`'s. What others know of it comes from what they saw or heard (the news layer).
- Not a model of every pair: only pairs who met, lived together or have history.

## 6. Where it meets the fixes

The witnesses taken down at the moment (fix 2) say who saw a betrayal or a rescue; their feelings for the doer change too. A secret is a belief few hold (fix 1's store). A gift, a favour and taking a disciple are actions (fix 3). An ally's coming is `answersCall` (fix 3 asks for it). See `docs/13-fixes-brief.md` §5.

## 7. Functions I am changing (files shared with the fixes lane)

| File | Functions |
|---|---|
| `src/sim/factions.ts` | `opinion`, `elect`, `nameHeir`, `appointStewards`, `devoted`, `plots`, `seenBy`, `tellsOfPlot`, the contempt part of `factionYear` (all B2); `elect` (names the runner-up), `nameHeir` and `succession` (contests remembered, B3); `opinion` and `devoted` take the world's tuning, and `challenge`, `plots`, `coup`, `hardTimes`, `desert` and `factionYear` pass it; `score` (a rival's seat only if known) (review fixes, 16 Dec); later `grudge`, `kinIn` |
| `src/sim/life.ts` | `die` (B1: the dead keep no acquaintances; B3: sworn kin, a master and disciples grieve and remember the killer), `enrol` (B2: remembered as taken in), `remember` (B3: a betrayal by one's own master or disciple weighs double), `householdSurname` (15 Dec: a child of a family named by its seat, "Yao family of Wuping", still takes the family's surname); later the household part of `births` |
| `src/rules/skill.ts` | `rises in rank` (B2: a crossing guarded by a stronger housemate is remembered of them; B3: one's master stands guard if there), `speed` (B3: teaching and being taught) |
| `src/sim/wants.ts` | `wantsOf` (the bond want reads loyalty, B2) |
| `src/sim/economy.ts` | `economy` (work pay shared pro rata) and `shareOut` (new) (review fixes, 16 Dec; the fixes lane's loan had ended) |
| `src/sim/treasures.ts` | `seatGate` and `treasureYear` pass the world's tuning to `opinion` (review fixes, 16 Dec) |
| `src/sim/types.ts` | `Bond` (B1, new), `Person` (new fields `bonds` (B1), `master`, `disciples`, `sworn` (B3); later `debts`), `Memory` (new kinds `taken_in` (B2), `taught`, `rivalled` (B3)) |
| `src/sim/step.ts` | `BOND_TICKS` and the calls to `bondsYear` (B1) and `mastersYear` (B3) in `step` |
| `src/sim/masters.ts` | New (B3), mine alone |

## 8. Decisions and questions for the owner

| # | Question | My default until you say |
|---|---|---|
| 1 | Should a master be chosen only within one's own order or family, or may a wandering expert take a disciple from anywhere? | Within the house first; a wandering expert may take a disciple with no house |
| 2 | Sworn kinship: a custom of this world, or too much of a trope? | Built as a general tie (two long friends of loyal temper swear, §4.3); off with one number (`sworn.max` 0) if you do not want it |
| 3 | Should a broken promise be known widely (a name for faithlessness), or only to those wronged and their friends? | Spread as news, like any event: by witnesses and talk |
| 4 | When elders elect a leader, should strength count most, or whom they like and trust? Today, among the strongest few, liking and trust win: 90% of council leaders are not the strongest of the electors (§4.2) | As it is: liking and trust among the strongest few. Strength counts more with one number (`council.electRealmWeight`) |
| 5 | Should a master matter more to a disciple's climb? Today a disciple trains 20% faster while the master is with them, and takes in the master's beliefs. Over a life it adds little (§4.3), and the tie matters mostly through feeling | As it is. A master can count for more with `master.speed`, or by teaching for longer |
