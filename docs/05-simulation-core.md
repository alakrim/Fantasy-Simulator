# 05: The Simulation Core

> **Status:** rewritten for the core (Dec 2026), from the running simulation of the project this core came from. The mechanisms are the same; the setting is gone, and power comes from a ruleset (§3, `17`). Every number is in `data/tuning/*.json`, most of them placeholders. Measured numbers below come from the scripts named beside them, run under the default skill ruleset; the old project's measurements were made under other rules and are not repeated here.
> **Code:** `src/sim/` (§11). **Tests:** `tests/sim-*.test.ts`, `tests/laws.test.ts`, `tests/fixes/`.

---

## 0. What it is

A world is made of people. Factions are made of those people. Every year each person lives, marries, trains, tries to rise and dies. Each faction's leader and elders choose what it does, each from their own temperament, grudges and situation. History is what comes out. Nothing is written in advance, and no rule names a kind of faction.

```bash
npm run world -- "Crimson Winter" 300          # census, factions, great events
npm run world -- "Crimson Winter" 300 --why    # how each council voted last
```

## 1. The year

`clock.ticksPerYear` ticks make a year (36). The year's work is spread over its ticks (§1.1).

| When (out of 36) | What happens | Code |
|---|---|---|
| Tick 0 | The dead leave the list of the living; factions at war with the same foe warm to each other; deaths; growing up; births | `life.ts`, `factions.ts` |
| Tick 9 | Marriages; wanderers appear and join or found factions | `life.ts` |
| Tick 18 | Each faction forms its beliefs about the others (§5.3) | `intel.ts` |
| Tick 22 | Rare treasures: the dead's pass on, new ones appear, stores hand them out (§6.3) | `treasures.ts` |
| Ticks 4, 13, 22, 31 | A quarter of the people each: the year among others (bonds, masters and disciples; `14`) | `bonds.ts`, `masters.ts` |
| Tick 27 | Harvest, minerals, unrest, revolts, upkeep | `economy.ts` |
| Each person's own tick | They take in last year (temperament), memories fade, they weigh wants and fears, set out or come back, withdraw or come out, live the ruleset's year (train, try to rise), and notice the world's laws | `temper.ts`, `life.ts`, `wants.ts`, `journeys.ts`, `seclusion.ts`, the ruleset, `knowledge.ts` |
| Every tick | Those on the road take a step; running actions advance | `journeys.ts`, `actions/` |
| Each faction's own tick | It settles its year (succession, archivist, stewards, who moves out or deserts, dissent, heirs, challenges, plots, renown), then its council meets and acts | `factions.ts` |
| Tick 35 | What was seen this year spreads (`08`) | `news/` |
| End of year | The year's state hash is stored | `step.ts` |

### 1.1 Smooth ticks

The game steps one tick at a time in play, and as fast as it can when advancing (`02` §4.1). A tick that does a whole year's work at once is a stall the player feels. So anything done once a year for everyone runs on each person's or faction's own tick, and each of the world's yearly passes has a tick of its own. Nothing the simulation decides with is kept between ticks outside the saved state, so a save taken mid-year carries on exactly. `npm run smoothness` times every tick.

## 2. People

- **Birth.** A child's gift comes from the ruleset (`childGift`). Families arrange marriages.
- **Ungifted children.** A family keeps its ungifted children as kin, because they carry the blood: their children may be gifted. How many grown untrained kin it keeps is the head's choice, and each costs the household (§2.1). In orders and companies, an ungifted child grows up among the common people, counted but not followed.
- **Marriage.** Each faction's head judges matches by gift, rank, standing with the other side and their own pride. If the two sides cannot agree, there is no match. A leader never marries out of the faction they lead.
- **Death.** Age (`lifespan.<rank>`), illness (`death.<rank>`), battle, duels, executions and coups.
- **Memory.** Kin remember who killed their own. Children inherit grievances at half strength. Memories fade.

### 2.1 What mercy costs

Keeping many untrained kin is the head's choice, and a merciful head pays for it.

| Rule | What it does |
|---|---|
| The head's choice | Each year the head decides how many grown untrained kin to keep per county held, as far as their mercy goes: 100 − (ruthlessness + greed) ÷ 2 |
| The stores run short | Then a head keeps fewer, as far as they are prudent |
| The price of mercy | Each grown untrained kin costs `upkeep.commonKin` wealth a year. A household short of wealth trains slower (`skill.shortage` in the default ruleset) |
| The price of hardness | Whoever is turned out, and their close kin who stay, hold it against the head. Fewer kin also means fewer children, and so fewer gifted ones |

`npm run mercy` (8 seeds) sets every family head to one choice at year 30 and counts the next 60 years:

| | Keep none | As their temperament has it | Keep the most |
|---|---|---|---|
| Families surviving | 44 of 79 | 47 of 79 | 49 of 79 |
| Wealth per surviving family | 930 | 279 | 252 |
| Trained and above | 166 | 301 | 294 |
| Gifted children born | 103 | 194 | 216 |
| Members holding it against the head that kin were turned out | 42 | 173 | 104 |
| Family-years short of wealth | 900 | 1270 | 1655 |

Hard heads end richest but with half the trained members; merciful heads have the most gifted children but are short of wealth most often; heads who follow their temperament trim kin when the stores run short, and are resented most for it.

### 2.2 What a household can provide

**Provision** is how well a household has provided of late, from −100 (hard times) to 100 (prosperous). A year short of wealth lowers it (`provision.fall`); a year with three years' upkeep in store raises it (`provision.rise`); otherwise it drifts toward nothing.

| Effect | Rule |
|---|---|
| **Content or sour** | Members think better of a leader whose house provides (up to `provision.regard`), worse in hard times |
| **Careful with marriage** | A prosperous house asks more of a match and weds its people to commoners less often; suitors are drawn to it |
| **No room for another mouth** | In the hardest times, a family weds its people to commoners less often |
| **Going elsewhere** | In a family in hard times, each grown member weighs going, as far as hunger pushes them and ambition outweighs loyalty. Blood holds them; the devoted never go; the head, the heir and the head's spouse stay. An unwed trained member seeks an order that will take them; others mean to marry into another household; a married couple leaves with their young children only if both are pushed hard |

`npm run provision` follows every family every year, grouped by provision.

## 3. Power: the ruleset

The core does not say what makes someone strong. It asks the ruleset (`src/sim/rules.ts`, `17`): the ranks, a person's gift and strength, and how they grow each year. The default ruleset (`src/rules/skill.ts`) is one plain skill: the gifted train, fill the levels of their rank, and try to rise when they believe their chances good enough for their temper. A trial costs wealth, held in escrow and then spent (`actions/`). From the Expert rank up, each level and trial needs a rare treasure (§6.3).

What the core adds under any ruleset: a wound halves a person's strength for a while, and arts honed in seclusion add to it (`power.ts`).

## 4. Economy and reach

| Flow | Rule |
|---|---|
| The common people | Grow toward the county's carrying capacity; raids cut them |
| Tax | Grain from the common people, sold for wealth |
| Minerals | Wealth from what can be dug (`economy.mineralWealth` a year for a county of 100 minerals) |
| Upkeep | Every member from the trained rank up draws wealth (`upkeep.<rank>`), and so does every grown untrained kin a family keeps; each war adds 40% |
| Work | While a household's provision is below 50, its grown people up to the Adept rank work for wealth where they live (`work.pay.<rank>`). There is one job a year per 2,000 people in the county, shared by everyone working there. Work takes 30% of their time. Leaders, stewards and experts do not work; companies earn by escort instead |
| Escort work | A company earns from escort jobs where its people are, one job per so many people; swords beyond the jobs earn nothing |
| The unpaid leave | After a year short of wealth, each grown trained member of an order or company who is not devoted to the leader may leave, as far as greed outruns loyalty. A family's people stay: it is their house |
| Reach | Rule thins with travel time from the seat: beyond 15 days, each day costs 2% of a county's income and adds unrest |
| Stewards | Every county beyond the seat needs a member to hold it, chosen by the leader (§5.2). A steward calms the county; a county no one holds grows restless |
| Revolt | A county at 90 unrest may throw off its ruler (never the seat) |

Wealth is conserved and accounted for (`actions/accounting.ts`): it is minted (harvest, minerals, work), moved, held in escrow while an action runs, and burned (upkeep, fees). Keeping to itself for a year calms a faction's lands, so conquest has a cost that falls hardest on those who conquer most.

## 5. Factions are their people

### 5.1 The council

Each year a faction's **council** meets once: the leader (weight `council.leaderWeight.family` 3, `.order` 2, `.company` 4) and up to `council.size` 4 elders, the strongest grown members at hand, weight 1 each. Those withdrawn or on a journey do not sit. A leader away longer than `council.awayYears` (2) is stood in for by the one who would inherit, if grown and at hand.

Every councillor scores every option from **their own** temperament, memories and the faction's situation. The weighted sum decides. The chronicle says who wanted what.

| Option | What raises a councillor's score | What lowers it |
|---|---|---|
| Keep to itself | Prudence; recent losses; restless lands | |
| Claim an empty county | Ambition, greed; the county's worth | Prudence |
| Raid a neighbour | Greed, ruthlessness, grudges, being short of wealth; loot in reach × chance of success | Prudence, good relations |
| Make or press war | Ambition, ruthlessness, pride, grudges; the best enemy county in reach × chance of winning | Prudence, good relations, peril (§6.1) |
| Seek peace | Prudence; losses; years at war; being short of wealth | Pride, ruthlessness, grudges |
| Seek an alliance | Prudence, loyalty, good relations, a threatening neighbour | Pride |
| Take in recruits (orders, companies) | Ambition; too few trained members | Lack of wealth |

- **Strength is a means, not a reason.** Being stronger adds to the wish to fight only up to a cap; a war needs a prize, a raid needs loot, or someone needs a grudge.
- **Strength as believed.** Councils weigh others' strength and wealth as they believe them (§5.3), never as they are.
- **The weaker side can buy peace** with a county or a share of its wealth.
- **Coalitions.** Factions at war with the same enemy warm to each other, which opens alliances.

### 5.2 Leaders change, and so does the faction

| Mechanism | Rule |
|---|---|
| Succession | Families pass by blood first (§5.4); orders follow their custom (§5.5); companies go to the strongest |
| Challenge | Only where the strongest leads: a stronger member with ambition of at least 60, loyalty below 50 and a poor opinion of the leader may challenge them. The duel is decided by strength; 40% are to the death |
| Stewards | The leader gives each county beyond the seat to the member they trust most, with a weight for rank. So leaders favour kin and friends without a rule saying so |
| Dissent | Elders overruled by a wide margin hold it against the leader. Strong members left out of the council grow restless as far as ambition outruns loyalty. Anyone who thinks poorly of the leader grows restless (§5.6) |
| Schism | Comes out of a plot (§5.6). The rebels take the counties they hold as stewards, copy the old records, and start with a quarter of the wealth and a feud |
| Course change | When a new leader's first ten years differ sharply from the last leader's, the chronicle notes it |

### 5.3 What councils know of others

A council weighs war, raids and peace terms on what its faction **believes** about the others (`intel.ts`). Only the battle itself uses the truth.

| Evidence | Error in judging strength and wealth |
|---|---|
| A battle with them | None |
| Their land or people where ours are (watched) | ± 10% |
| Their land next to ours, or our allies' (known) | ± 30% |
| Rumour only | ± 60% |

Estimates are formed once a year and kept until better evidence comes, so they go stale.

### 5.4 Blood and roof (families)

A family led by someone who married in has been annexed softly: that is taboo. A child of the blood raised under another roof leading it feels somewhat off.

| Fitness to head a family | Who |
|---|---|
| 2 | Descends from the founder **and** came of age in this family |
| 1 | Descends from the founder, but came of age elsewhere |
| 0 | Married in, or joined from outside |

| Rule | What it does |
|---|---|
| Succession | The highest level wins; within it, the trained first, then the old head's children, grandchildren, siblings and nephews, then the strongest |
| Opinion | Members of the blood think 40 less of a head who married in, and 15 less of one raised elsewhere. Low opinion feeds dissent, challenges and schisms |
| Regency | With a child of the blood at home, one who married in holds the family as regent for them, and is resented less |
| Handing back | A head below level 2 hands the family to a fitter heir once one is grown, if their loyalty is at least their ambition |
| Kin across lines | Each close relative a councillor has in another faction makes them less keen on war with it, and keener on peace. Marriages bind factions without a rule that says so |

### 5.5 Customs of succession (orders)

Each order has a custom; one that breaks away keeps the custom it grew up with.

| Custom | Who leads next | What it does |
|---|---|---|
| The strongest | The strongest member | Anyone who outgrows the leader may challenge them |
| A named heir | Whom the master names, weighing each grown trained member by what they **themself** feel for them, their rank and their youth | No challenges. A member stronger than the heir resents the master |
| An election | The strongest grown members each vote: for themself if ambition outruns loyalty, otherwise for whom they think best | No challenges. A well-liked elder can beat a stronger one |

`npm run succession` counts who came to lead, by custom.

### 5.6 A leader's standing: renown, devotion, plots

| Rule | What it does |
|---|---|
| Renown | The leader's record, −100 to 100. Battles won and lost count against the odds; one's own dead, lost counties, revolts and bought peace take from it. It fades and dies with the leader |
| Admiration | Each member's opinion of the leader moves with renown, the young and the zealous most |
| Of one blood | Members of a family's blood think better of each other |
| Devotion | A member whose loyalty to the leader reaches 100 is devoted: never plots, always tells, stands between the leader and a blade |
| Plots | A restless, ambitious, strong member who is not devoted may start a plot and sound out those they judge to favour them. Those asked may tell the leader, as far as they are loyal |
| The leader's eye | A leader may notice a plot, the likelier the more cunning they are and the more who know |
| Coming to light | A ruthless leader has the plotter executed; a gentler one casts them out |
| Breakaway | A plotter who could not lead in the leader's place leaves, with all who favour them (§5.2) |
| Coup | A plotter who could lead, and is ruthless, strikes when stronger than the leader and the devoted. The killer leads; the dead leader's kin remember |
| Clues | One of the faction's people may see a plotter win someone over; they tell the leader in private only if they think 80 or more of them |
| What a leader has heard | Each faction keeps what its leader was told in the last 10 years, with who told it (`reports.ts`). It is not proof |

`npm run standing` (8 seeds) gives every leader one record at year 30 and counts the next 20 years:

| | Great victories (renown 100) | As they are | Bitter defeats (renown −100) |
|---|---|---|---|
| Members devoted to the leader at once (%) | 80 | 12 | 2 |
| The young holding the leader in awe (chronicle) | 46 | 2 | 0 |
| Plots that struck with no whisper heard | 1 | 1 | 17 |
| Breakaways | 0 | 1 | 7 |
| Coups (failed) | 1 (0) | 0 (0) | 7 (4) |
| Leaders still leading at the end | 84 of 119 | 83 of 119 | 75 of 119 |

After victories most members are devoted; after defeats there are many more plots, breakaways and coups.

## 6. Conflict

- **Power** comes from the ruleset (§3). Counties add levies from their common people; defenders get a home bonus.
- **Battles.** One roll weighted by power decides. Deaths fall on both sides; higher ranks are shielded from lower ones. The defenders remember who came for them.
- **Raids** carry off a share of the defender's wealth.
- **Wars** are declared and fought each year the council presses them. Winning a battle takes the county fought over.
- **Ending.** A faction with no land and no fighters is destroyed. One with no one left who can train ends.

### 6.1 The heights

From `duel.minRank` up (Expert, by default), the greatest of each side meet before a battle.

- An advantage is **clear** when one has at least `duel.clearPercent` (150%) of the other's power.
- The loser dies (70% if clear, 30% if not) or flees, badly hurt.
- If the advantage was not clear, the winner is wounded too: half strength for `duel.woundYears` (10).
- **The land pays.** Half the county's people are lost, and a fifth in each neighbour; unrest rises.

**What a council knows of a rival's expert** (`expertOf` in `intel.ts`) comes only from evidence: what its people saw, what news reached it (less sure with each telling), and who fought against it. It remembers for years, until it hears they died.

**Deterrence.** Before a raid or war on a faction believed to have an expert, each councillor weighs the peril: outmatched (a large peril, larger for the prudent), matched (a smaller one, more for the one who would have to fight), or outclassing them (none). A blow away from the expert's seat carries a quarter of the peril. A rumour weighs less than a sighting; an expert heard to be in seclusion may not come out. **Knowing of no expert is not knowing there is none:** if a council does not see a rival's seat, each councillor fears what may be there as far as their prudence goes.

`npm run heights` runs worlds as tuned and with councils blind to the peril. `npm run rivals` compares what councils believe of rival experts with the truth.

**A known quirk.** A council that knows a lesser expert surely may take a faint rumour of a greater one for the truth, and fear less (`tests/sim-rivals.test.ts`). It comes from the rule that the higher standing wins regardless of certainty.

### 6.2 Land is a burden; experts keep to their training

| Cost | Rule |
|---|---|
| Time spent ruling | A leader spends 10% of their time ruling the seat, and 3% more per county beyond it; a steward 25%. The ruleset takes it off training (`duties.ts`) |
| Local quarrels | Each county's unrest takes time to settle |
| Talent spread thin | Defenders within 6 days rally to a battle; attackers march from up to 30, but stewards stay home |
| Upkeep | Each county beyond the seat costs `upkeep.county` a year, more when restless |
| Experts keep to their training | From `duel.minRank` up, a person holds no county, defends only where they live, and marches only to a fight they voted for |

`npm run land` compares worlds as tuned with worlds where land is free.

### 6.3 Rare treasures

- **What:** a treasure appears now and then in a county (`treasure.perMille` a year). Land does not make more of them.
- **Who hears of it:** factions that know that county, and anyone with no house within `treasure.wandererDays`. People living there may spot signs of it.
- **What it is for:** whatever the ruleset says (`needsTreasure`). In the default ruleset, from Expert up, each level and each trial uses one up.
- **Seeking:** one who needs a treasure, and has heard of one, may set out for it on a journey (`06` §3.5). Each search at the place finds it with a 40% chance.
- **Fighting for it:** rivals of different factions at the same treasure weigh each other by what they can see; a prudent one may yield, otherwise they fight by the duel rules. The loser remembers.
- **After death:** a treasure passes to whoever killed its holder, or to the holder's faction, whose leader gives it to a member who needs it.
- **Unclaimed:** a treasure no one takes is gone after `treasure.fadeYears`.

`npm run treasures` counts who seeks, who fights and who waits.

## 7. What the map sees

The map draws only what one house knows (`projection.ts`, `04`): a county no one of theirs has seen or heard of is black. Layers show owners, terrain, people, minerals and the like, as far as the house knows them.

## 8. Does the world stay alive?

`npm run equilibrium` (12 seeds, 300 years; min / median / max over seeds):

| Measure | Century 1 | Century 2 | Century 3 |
|---|---|---|---|
| Factions | 9 / 14 / 25 | 12 / 22 / 29 | 9 / 23 / 36 |
| Families | 4 / 9 / 21 | 7 / 17 / 25 | 4 / 18 / 30 |
| Largest faction's share of the land (%) | 13 / 24 / 33 | 24 / 34 / 41 | 26 / 41 / 60 |
| Wars | 23 / 33 / 38 | 12 / 39 / 68 | 22 / 42 / 76 |
| Counties taken | 41 / 74 / 97 | 18 / 96 / 137 | 41 / 117 / 158 |
| People alive | 330 / 549 / 800 | 465 / 808 / 1105 | 827 / 1082 / 1405 |
| Changes of leader | 15 / 22 / 42 | 8 / 26 / 47 | 11 / 24 / 52 |
| Highest rank reached | 4 / 4 / 5 | 4 / 4 / 5 | 4 / 4 / 4 |

Of 36 centuries, none was stagnant and none collapsed; one ended under a hegemon (60% of the land), which had not lasted a century. The whole run took 170 s.

Under the default numbers, almost no one rises past Expert (rank 4) in 300 years. The top ranks exist but are not reached; that is a tuning matter for a project (`skill.yearsPerLevel.*`).

## 9. Does behaviour come from the people?

`npm run leaders` (8 seeds): every leader is given one temperament at year 30, and the next 30 years are counted.

| Event | Hawkish leaders | As rolled | Dovish leaders |
|---|---|---|---|
| Wars declared | 76 | 59 | 25 |
| Counties taken in war | 236 | 147 | 42 |
| Empty counties claimed | 95 | 62 | 15 |
| Peace bought with tribute | 7 | 11 | 15 |
| Alliances | 7 | 4 | 1 |
| Revolts | 56 | 19 | 3 |
| Schisms | 2 | 3 | 6 |
| Deaths in battle | 669 | 534 | 148 |

The same factions, with different leaders, behave differently. Nothing in the rules names a warlike faction.

## 10. Honest limits

- **Lifespan follows rank.** The default numbers let rank extend life (60 years untrained, 3000 at the top), and the balance leans on it (`17` §9).
- **The common people are counted, not followed.**
- **One ruleset per process** (`17` §9).
- **Numbers are placeholders.** The measured tables show the kind of world, not a tuned one.

## 11. Files

| File | What |
|---|---|
| `types.ts` | The world's state |
| `world.ts`, `start.ts` | Making a world; the start of a game |
| `step.ts`, `clock.ts` | The clock |
| `rules.ts` | The ruleset seam |
| `people.ts`, `names.ts`, `life.ts`, `lineage.ts` | People, births, deaths, marriages, blood |
| `temper.ts`, `wants.ts`, `grudges.ts` | Temperament, wants and fears, grudges |
| `bonds.ts`, `masters.ts` | Relationships; masters and disciples |
| `seclusion.ts`, `journeys.ts`, `treasures.ts` | Withdrawing, travelling, rare treasures |
| `factions.ts`, `standing.ts`, `duties.ts`, `reports.ts` | Councils, succession, standing, time spent ruling, what a leader was told |
| `economy.ts`, `reach.ts` | Wealth and reach |
| `conflict.ts`, `power.ts`, `intel.ts` | Battles and duels; strength; beliefs about others |
| `laws.ts`, `knowledge.ts` | Hidden laws and beliefs about them (`03`) |
| `knowing/`, `actions/`, `news/` | The belief store, the action lifecycle and wealth ledger, news (`13`, `08`) |
| `projection.ts`, `views.ts` | What one house sees, for the map and the screens |
| `chronicle.ts`, `tuning.ts`, `util.ts`, `geo/` | The record, numbers, helpers, placeholder geography |

## 12. Decisions and questions for the owner

- Keep rank-based lifespans in the default, or tune the default for ordinary lives (`17` §9)?
- Should the default ruleset reach its top ranks within a few centuries? Now no one passes Expert.
- The quirk in §6.1 (a faint rumour of a greater expert replaces surer knowledge of a lesser one): fix it in the core, or leave it?
