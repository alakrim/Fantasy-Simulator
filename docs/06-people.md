# 06: People with Minds of Their Own

> **Status:** rewritten for the core (Dec 2026), from "Cultivators as People" in the project this core came from. Built: temperament that life moves (§3.1), wants and fears (§3.3–3.4), journeys (§3.5), seclusion (§3.6). Not built: marks as names for what someone has become (§3.2), plans (§7). Every number is a placeholder in `data/tuning/sim.json`. Measured numbers come from the scripts named beside them, under the default skill ruleset.

## 1. What a person is today

A person has a temperament (eight traits), hidden aptitudes, a gift and rank from the ruleset, memories, bonds with others (`14`), wants and fears, and beliefs about the world's hidden laws (`03`). They are born, marry, train, rise or fail, fight, withdraw, travel, lead, plot and die, all from the same rules (`05`).

### 1.1 Does temperament shape a life?

`npm run lives` follows everyone born in the world who reached the trained rank and died before the end, and compares the quarter highest in each trait at birth with the quarter lowest: rank at death, leading a faction, moving faction, dying by violence, being named in the chronicle.

## 2. What is still missing

- People act on few of their wants: journeys act on the want of a treasure, plots on the want of standing. The rest are weighed and held (§3.3).
- Fears are weighed, not acted on (§3.4).
- Plans over years are not built (§7).

## 3. A mind of their own

### 3.1 Temperament

The eight traits drawn at birth are kept as a person's **nature**. Their temperament starts there, and what happens to them moves it (`src/sim/temper.ts`, `temper.*`).

**When.** Once a year, on their own tick, each person takes in the year before: the memories they formed (by weight), what befell them (each kind once a year), and how they lived (hard times or plenty, ruling, seclusion).

**How much.**

| Rule | Amount |
|---|---|
| The young change most, the old least | 150% below age 25, 50% from age 150 |
| A trait moves freely in the middle and resists near its ends | Full step between 25 and 75, falling to nothing at 0 or 100 |
| The first time teaches most | The n-th time teaches 2 / (2 + n) as much |
| The proud learn some things differently | From pride 60 (`temper.proudAt`), the proud lesson replaces the plain one where there is one |
| All of it | `temper.percent` 100. At 0, people stay as they were born |

**What teaches what** (points, in the middle of the range, at full weight):

| Experience | It moves | If proud, instead |
|---|---|---|
| Humiliated | prudence +18, pride −23, loyalty −15 | ruthlessness +27, ambition +18, loyalty −20 |
| Betrayed | loyalty −30, guile +23 | |
| Wronged by close kin (on top of the wrong) | loyalty −25, ruthlessness +5 | |
| Kin killed | ruthlessness +15, prudence +8 | ruthlessness +30, pride +15 |
| Turned out | loyalty −30, greed +23 | |
| Helped (told of a plot against them) | loyalty +23, guile −8 | |
| Livid at a plot against a leader they love | ruthlessness +15, loyalty +12 | |
| Robbed of a treasure | greed +23, prudence +15 | ruthlessness +23 |
| Won a battle | pride +3, ruthlessness +3, prudence −8 | |
| Lost a battle | prudence +15, pride −12 | ruthlessness +18 |
| Wounded | prudence +23 | ruthlessness +23 |
| Rose a rank (`trial.passed`) | ambition +8, pride +6, zeal +12, prudence −9 | |
| Failed a trial | prudence +23, zeal −12, pride −6 | |
| Hurt in a trial (`trial.injured`) | ambition −38, prudence +30, zeal −23 | ruthlessness +30, ambition −15 |
| Plotted | guile +12, loyalty −8 | |
| Bereaved | loyalty +5 | ambition +9 |
| Married | loyalty +5, ruthlessness −3 | |
| Had a child | prudence +6, ruthlessness −5, ambition −3 | |
| A year of hardship / plenty | greed +3, loyalty −1 / pride +1, loyalty +2, greed −3 | |
| A year ruling / in seclusion | pride +2, guile +3 / prudence +6 | |

The trial lessons are the default ruleset's (`undergo(p, 'trial.*')`); a project's ruleset names its own experiences and adds their lessons to `sim.json`. `npm run temper` measures how far people move and what it changes.

### 3.2 Marks

Marks are names for what someone already is: their temperament, memories and history ("vengeful" is a deep grudge and high ruthlessness). Only those who know the person well enough see them. The news layer builds them (`src/sim/news/marks.ts`, `08`); `npm run news:marks` counts them.

### 3.3 Wants

Each year every grown person (`want.age`) weighs a short list of wants and holds the strongest few (`want.held`). A want's weight is how much it matters to them (temperament), times how far they are from it (situation), times whether they believe it can be had (`src/sim/wants.ts`, `want.*`).

| Want | Who weighs it | Its weight | Acted on |
|---|---|---|---|
| The next rank | Those who can rise (`Ruleset.nearRise`) | Ambition plus half their zeal; more the nearer they are; more when little life is left | Through the ruleset's trials |
| A rare treasure | Those who need one (`Ruleset.needsTreasure`) | A base plus half their ambition | Journeys (§3.5) |
| Standing: to lead, to be heard | Members who do not lead | Ambition, half their pride and dissent, less half their loyalty | Challenges and plots (`05` §5.6) |
| Revenge on someone | Anyone with a grudge against a living person | The grudge, times ruthlessness and pride, times their reach (less against the stronger) | Not yet |
| Gifted heirs | From age 20 | Zeal; less with each gifted child living | Not yet |
| Wealth and comfort | Everyone | Greed, more in hard times; those with no house count as halfway to the worst | Work and leaving (`05` §2.2, §4) |
| A bond with their leader | Members who think well of their leader | Loyalty times opinion | Not yet |
| Safety | Anyone who fears something | Their worst fear, times prudence | Not yet |

What someone knows of another's strength is what they have seen of them (`08`).

### 3.4 Fears

A fear is a belief that something will take what they hold, so a false rumour frightens as much as a true one. Each grown person holds their strongest few (`fear.held`). Every fear weighs more with prudence.

| Fear | Who holds it | Its weight |
|---|---|---|
| Running out of years before the next rank | Those who, at their pace now, would need more years than they have left (`Ruleset.yearsToRise`) | The shortfall, with ambition |
| An enemy | Anyone someone else holds a grudge against | The grudge; in full if the enemy is stronger, less if equal or weaker, less if far |
| Losing what they hold | Holders of a treasure, when others who need one are near | A base, plus some for each rival |

`npm run wants` tabulates wants and fears by rank, age and temperament.

### 3.5 Journeys

A person sets out for a county for a reason, goes there county by county along the roads, does what they came for, and comes back, or does not (`src/sim/journeys.ts`, `journey.*`). The one reason built is a rare treasure (`05` §6.3): one who needs a treasure, and has heard of one, may set out for the nearest. No one sets out after a treasure someone of their own house is already on the road for. At the place, each search finds it with a 40% chance; after a few tries they give up. Rivals of different houses at the same treasure weigh each other by what they can see; a prudent one may yield, otherwise they fight. While away they sit in no council and fight in no battle at home. A leader leads from the road for a short absence; a longer one hands the seat to whoever would inherit (`05` §5.1).

`npm run journeys` runs worlds as tuned, and with people half and twice as likely to set out.

### 3.6 Seclusion

A trained person withdraws for a while, for what they are going through (`src/sim/seclusion.ts`, `seclusion.*`):

| Why | When |
|---|---|
| Wounds | Wounded: they withdraw to heal, and heal sooner |
| A plateau | At the ruleset's limit and not yet ready to rise (`Ruleset.atLimit`): the prudent withdraw to prepare |
| An art | To hone an art, which adds to their strength in a fight (`seclusion.art.*`) |
| Small gains | For a little faster training |

The chance a year rises with rank (`seclusion.chance.<rank>`) and with ambition, and falls while their house is at war. Leaders and stewards withdraw only to heal or at a plateau. **While withdrawn** they sit in no council, fight in no battle, hold no county, do no work and seek no treasure. Their household knows; outsiders living in the same county may notice (`08`).

`npm run seclusion` counts who withdraws, why, and what it costs their people.

## 4. Being seen

A person is seen by others only as far as others can see: a stranger's rank is read from what shows, the prudent and cunning hide their strength, and those far above look only "far beyond me" (`08`, `src/sim/news/perception.ts`).

## 5. Person to person

What one person feels for another, and the ties they make (friends, rivals, masters and disciples, sworn kin), are in `14`.

## 6. The beginning is small

A game starts with one house among many (`src/sim/start.ts`, `16`). The great events of the world happen far away and arrive as news, if at all (`00` §2).

## 7. Not built: plans

Plans are steps over years toward a want: seeking a master, a match for an heir, revenge when stronger, flight from an enemy. None is built. A project that wants people to act on more of their wants builds them here, from general rules.

## 8. Decisions and open questions for the owner

- Which wants should people act on next (revenge, heirs, safety)? Each needs a general mechanism, not a script.
- Fears change nothing yet. Should they (keeping the household home, seeking protection)?
