# 19. The line engine: many lines, chosen by what is true for the reader

> **Status:** Built for the news, 26 Dec. The owner proposed "storing thousands of lines (AI generated) and keeping them for dialogues, planning, etc., with a good engine behind to choose cohesive dialogues and plans with those lines, highly adaptable to the situation". This is that engine, first used where the review (`docs/18` §1) found the worst text: the news a house reads. The model writes lines **before play**; during play the engine only chooses and fills, with no network, no cost and the same result every time. Numbers come from `npm run text` (4 seeds, the three largest houses of each, 60 years after year 100) and `npm run lines`.

## 1. The idea

| | Writing at play time (a model per line) | A bank of lines, chosen at play time |
|---|---|---|
| Cost | A call per line | Nothing during play |
| Offline | No | Yes |
| Same world, same words | No | Yes: the choice is a hash of the item and the reader |
| Can it invent a fact? | Yes, and must be checked each time | No: a line can only use the slots and facts it declares, and is checked once, when it enters the bank |
| Variety | High, but drifts | As high as the bank is deep and the facts are fine |

The owner's rule, "the simulation decides, the AI only voices" (`CLAUDE.md`), fits this exactly: the model is an author, not a decider.

**What the bank cannot do is plan.** A line says what happened, or what a person decided. It never decides. Plans come from the simulation (the council, and later undertakings, `docs/18` §3), and the bank words them. If lines chose plans, the lines would become the script the owner can already see.

## 2. How it works

`src/text/lines.ts` holds the engine. The bank is `data/content/lines.json`, and a project brings its own with `useLines` (`docs/17`).

A bank has **topics**. Each topic declares its **slots** (what a line may say: `{who}`, `{house}`, `{county}`) and its **facts** (what a line may test: `ours`, `side`, `sure`, `kind`). Each **line** has text and a `when`: the facts that must hold for it.

| Step | Rule |
|---|---|
| Fit | Keep the lines whose `when` all hold. A value, a list (any of them), or `"!x"` (not x). Fallback lines only when nothing else fits |
| Prefer | The most specific level wins: a line for "a battle, one of ours" beats a line for "a battle". If that level has fewer than 3 lines, the next level joins, so one narrow line does not repeat for ever |
| Avoid | Lines used for the last `news.text.lookback` (3) items of the same kind are skipped while anything else fits |
| Choose | A hash of the world's seed, the reader and the item. The same item always reads the same for the same house |
| Fill | Slots filled; `[one|another]` choices made by the same hash; spaces tidied; a capital at the start |

Text is chosen **when it is shown**, not stored. A news item already keeps everything it was built from: the kind, who the house thinks it was, where, who told it, how many hops, how sure. So the same event reads differently to different houses, and changing the bank changes no saved world. The golden hashes did not move.

### 2.1 The news

`src/text/news.ts` tells an item in two lines from two topics:

| Topic | Says | Facts it tests |
|---|---|---|
| `news.what` | What happened, as a clause: "our own Halric Harrow fell in battle in Coldmarl" | kind; whether the subject is named; whether their rank is known; whether they are ours; the house's side (us, ally, kin, war, feud, other); home county; the same kind, place and year heard before |
| `news.frame` | How it reached us: "Word from the Dunmore family, not yet certain: …" | first-hand, from one of ours, or rumour; seen from afar; the teller is the subject; sure, likely or thin; come a long way; ours; side; kind |

**Beliefs, not truth** (`docs/03` §6). Every fact comes from the item as the house holds it, and from the house's own ties. A distorted rumour is told as the house believes it, and nothing in the teller knows it is distorted. "Seen from afar" is read from the item's starting certainty, which is lower for a glimpse (`news.rumour.certaintyOmen`) than for a sighting.

### 2.2 What the checker refuses

Every line passes `checkBank` before it is used: a test fails on any problem.

| Refused | Why |
|---|---|
| A slot or fact the topic does not declare, or a value a fact cannot take | The engine could not fill or test it |
| A digit | Numbers come from slots |
| A capital letter inside a sentence, other than in a slot | A capitalised word is a name, and names come from the world. This is what keeps generated lines from inventing lore |
| Unbalanced braces or brackets, an empty choice, a repeated id, a line over 220 characters | Broken lines |

## 3. Drafting lines with the model

`npm run lines` reports how full the bank is, kind by kind, thinnest first. Drafting is a separate step for authors:

```bash
node tools/lines.ts draft news.what death.battle 12 --when '{"ours":true}'
```

| Step | What happens |
|---|---|
| Prompt | The topic's slots and rules; what the kind means, in plain words; the facts that hold; the lines the bank already has. `--dry` prints the prompt and calls nothing |
| Model | Through `src/ai/client.ts` only, with keys from `.env` (`docs/10`) |
| Screen | Each line is checked like the bank, and refused if it repeats one |
| Drafts | Survivors go to `data/content/lines.drafts.json`, never straight into the bank |
| Adopt | After a person reads them, `node tools/lines.ts adopt` moves the drafts that still pass into `lines.json` |

To reach thousands of lines, draft per cell: each kind, times the facts that change how it should be said (ours, an ally's, an enemy's, again, sure or thin). No key is set in this repository yet, so no lines have been drafted: the 174 clauses and 27 frames in the bank were written by hand.

## 4. Measured (`npm run text`)

| | Before (last commit) | Now |
|---|---|---|
| Lines read | 3,821 | 3,821 |
| Lines showing a code name, e.g. "(peace.tribute)" | **16%** | **0%** |
| Distinct lines | 76% | 93% |
| Share held by the ten commonest shapes, names taken out | 7–9% | 6% |
| Lines about our own house or people | 14% | 14% |

The last row did not move, and should not have: it is what the house hears, not how it is said. Ranking and grouping news by tie to us is the next screen change (`docs/18` §3 item 2).

The simulation's own stored text (read by the tools, the voice layer and the dashboard) no longer shows codes either. Its last fallback now takes its clause from the same bank.

| Stored before | Told now |
|---|---|
| Word from Dunmore family (68% sure): Dabri Weston saw in Marlelm Vale: fighting involving Red Oath in Marlelm Vale | People of the Dunmore family say that our allies, Red Oath, won a battle in Marlelm Vale. |
| Word from Red Spears (68% sure): Os Drake saw in Redgrey Marsh: Red Spears (peace.tribute) in Redgrey Marsh | By most accounts Red Spears bought peace with wealth, so Red Spears say. |
| Tamsa Marsh saw in Westdun Ridge: Mar Dask (Expert) rose to a higher rank in Westdun Ridge | Our own Mar Dask rose to Expert, reports Tamsa Marsh, who was there. |
| Word from Zell family (24% sure): … died in Marlelm Vale — said to have happened in Hartbrook. — said to have happened in Kingsmarl Vale. | Word has come a long way, by way of the Zell family: Tor Dunmore did not come back from the fighting at Kingsmarl Vale. |

## 5. Next

| Use | What it needs |
|---|---|
| Speech (`src/voice`): people answering as themselves | Topics keyed to the speaker's temperament band, feeling toward the asker, and one shared memory. The voice layer already decides what is told, kept back or bent; the bank words each claim |
| The chronicle, the house's story, "the year in the house" | Topics per kind, read from the house's view |
| The elders' reasons (`docs/18` item 15) | The simulation must first say which fact separated the courses; the bank then words it |
| Lines that adapt more | More facts. The bank can only be as fine as the facts: why someone married, left or set out is not recorded yet (`docs/18` §2). Every new cause the simulation records is a new fact lines can use |
| Cohesion in a conversation | A topic's lines can test facts that the conversation keeps: what was said, the speaker's mood. As in the rule-matching dialogue of some games, where each line spoken writes facts back for the next |

## 6. Decisions and questions for the owner

| # | Question | Suggestion |
|---|---|---|
| Q1 | A key for drafting. Which model writes the lines? The game uses `z-ai/glm-5.3-flash` for speech, and chose another model for the scroll | Any good writer: drafting is done once, and every line is screened and read |
| Q2 | Who reads drafts before they are adopted? | You, or one reviewing pass by an agent with your style notes. Never adopt unread |
| Q3 | The voice of the lines: plain and dry as now, or something warmer or older? | Write five sample lines in the voice you want; they become the style guide in the prompt |
| Q4 | How big should the bank grow? | Grow it where `npm run lines` shows it thin, and where `npm run text` shows a shape repeating. Size is the means, not the goal |
