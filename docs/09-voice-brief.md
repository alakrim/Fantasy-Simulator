# 09: Brief for the Voice Layer

> **Status:** Draft 1. Written by the simulation side for the news agent, who builds this next. The owner approves changes.
> **Read first:** `00-north-star.md` (the goal: "a hermit answers as himself"; the world is a mystery to the player), `AGENTS.md` (the voice lane and its rules), this brief, then `02-simulation-architecture.md` §9 (the voice layer as designed), `06-people.md` §3 (temperament, wants, fears) and your own `docs/news-notes.md`.
> **Your notes, design and requests:** `docs/voice-notes.md` (create it). The simulation agent answers there.

---

## 0. The job in one paragraph

Today nobody in the world can be asked anything. Your job is to let any person answer as themselves: what they know, what they will tell this particular asker, and how they feel about being asked. The **simulation decides** all of that, with plain deterministic rules: which facts the speaker holds, which they tell truly, keep back or bend, and in what mood. The **model only puts it into words**, and only when the owner has switched it on; until then a plain template voice speaks. Nothing said changes the world yet. You built what people see and hear (doc 08). This is the other half: what they say.

## 1. Who does what

| Who | Does |
|---|---|
| The simulation agent | The people, their minds and their choices. Later: what talking does to the world (memories, opinions), the player's requests and offers, and the moments where a council answers the player (doc 02 §9.5) |
| You (voice layer) | The speaker's frame (what they know and believe), the rule for what they will say, the template voice, the model voice, the voice log, the tools that show it |
| The model | Words, in character, from the frame and the decision. Nothing else |
| The owner | Whether the model is on, which provider and model, the spending cap, the tone |

## 2. What already exists

| What | Where | Use it for |
|---|---|---|
| A person: temperament (`personality`, and `nature` at birth), memories, rank, gift, method, faction, kin, seclusion, wounds | `src/sim/types.ts`, `src/sim/people.ts` | Who the speaker is |
| What a person wants and fears (top 3 wants, top 2 fears, with weight and target) | `p.wants`, `p.fears`, `src/sim/wants.ts` (doc 06 §3.3–3.4) | What is on their mind |
| What one person thinks of another | `opinion(w, a, b)` in `src/sim/factions.ts` | How they take the asker |
| Beliefs about the world's hidden laws (whatever the ruleset's library holds, `03`) | `p.beliefs`, readers in `src/sim/knowledge.ts` (`believedAnswer`) and `src/sim/laws.ts` (`read`, `answerOf`, `feeling`) | What they think is true, right or wrong |
| What a faction believes of others' strength | `f.intel`, `believed()` in `src/sim/intel.ts` | What a member may repeat |
| What a leader has been told, and by whom | `src/sim/reports.ts` | Secrets of the house |
| What was seen, heard and rumoured; impressions; marks; the perception gift; hiding strength | Your own `src/sim/news/**` | What the speaker knows of the asker and of others |
| The chronicle and its plain texts | `src/sim/chronicle.ts`, `data/content/chronicle.json` | Events, in words already approved |
| The voice layer as designed | doc 02 §9: the Decision Frame, the plausible set, JSON replies, cost, prompt injection | The plan of record. Where this brief is narrower, start with this brief |

## 3. What to build, in order

**V0. Spread the news pass (smoothness).** The owner: what matters is in-game smoothness. Since the clock was spread over the year (doc 05 §1.1), the news pass at tick 35 is the heaviest tick: about 5 ms, 10% of the year's work (`npm run smoothness`). Export `newsTick(w, T, tick)` from `src/sim/news/index.ts`; the clock already calls it on every tick when it exists, instead of `newsYear` at tick 35. Split the work so no tick carries more than about 5% of the year. The world's hashes must stay deterministic; the news digest may change. Measure before and after with `npm run smoothness`.

**V1. The speaker's frame.** `frameFor(w, T, speaker, asker, topic)` returns a plain object with only what the speaker knows or believes:
- who they are, as they see themselves: name, rank, house, what they want and fear;
- what they make of the asker: `impressionOf`, `knownMarks`, `opinion`, their memories of the asker or the asker's house;
- what they hold on the topic: their beliefs, their faction's news and intel, their own memories, with where each came from and how sure they are.

Topics are **structured, not free text**:

| Topic | What the frame holds |
|---|---|
| Themselves | Rank (as they would admit it), house, what they want, what they fear |
| A person | What they know of that person: name, apparent rank, marks, what they have heard |
| A faction | Its strength and wealth as believed, its leader, recent news of it |
| A place | Who holds it, what happened there lately, as heard |
| The laws as they believe them | Each law's question, their answer and how sure they are |
| What they have heard lately | The faction's news, newest first |

Two tests are required: building a frame leaves the world's state hash unchanged (read-only), and changing a true law or a hidden fact the speaker has no evidence of leaves the frame unchanged (beliefs, not truth).

**V2. What they will say.** For each fact in the frame, the speaker **tells it**, **keeps it back** or **bends it**. Decide it with general rules from what the speaker is and what they think of the asker:
- opinion of the asker, and of whoever the fact concerns;
- loyalty to their own house, when the fact is the house's weakness or secret (a plot, a leader's wound, a member in seclusion);
- guile and pride (who bends a fact, who boasts of it), prudence (who keeps quiet);
- whether the asker could check it.

Also decide a **stance** for the whole answer (warm, guarded, curt, hostile) from the same things. No rule may name a kind of person: a hermit refuses a stranger because his opinion of strangers is low and his prudence high, not because he is a hermit. Determinism as in the simulation: integer math, streams named `VOICE/…`, every number in `data/tuning/voice.json`. Measure with `npm run voice:candour`: how much is told, kept and bent, by the speaker's opinion of the asker and by temperament, over several seeds.

**V3. Speaking.** Two voices behind one interface:
- **The template voice** (the default): offline and deterministic. It turns the decision and the told facts into short plain sentences from `data/content/voice.json`.
- **The model voice**: used only when the owner has configured it. Send a frame and the decision; get back `{ speaker, line, tone }` as JSON (doc 02 §9.2). Then:
  - validate the reply, and fall back to the template on bad JSON, a timeout or an error, with no retry loops;
  - keep a **voice log** keyed by a hash of the frame and decision, so the same frame never calls twice and a replay reads the log;
  - put an asker's own words, if any, only inside a clearly delimited untrusted block (doc 02 §9.4);
  - stop at a spending cap in `data/tuning/voice.json`;
  - send the static parts (style guide) as a fixed prefix so they can be cached.

  Call the model only through `ask` in `src/ai/client.ts` (doc 10): OpenRouter first, NanoGPT if it fails, model `z-ai/glm-5.3-flash`, keys from the environment or `.env`. Pass `json: true` and read `r.json`. On an `AiError` (no key, or no provider answered), use the template voice. Tests pass `ask` a fake `fetch`.

**V4. Show it.** `npm run voice:ask -- "<seed>" <years> <speaker id> <asker id> <topic>` runs a world and prints the frame, the decision (told, kept, bent, stance) and the line. It uses the template voice unless the owner has set a key and passes a flag. Add every script to `tools/experiments.json`.

**Later, ask first:**
- flavour (chronicle summaries, rumour phrasing): off by default;
- diplomacy with the player (proposals, audiences): waits for the player's requests, which the simulation agent builds after the owner says whether the player is one person (the head) or the household.

## 4. The rules you work under

Everything in `AGENTS.md` for the voice lane, and:
- **The decision exists before any words.** If the model is off, slow or wrong, the answer is the same; only its wording differs.
- **Never put the truth in a frame.** No true laws, no hidden strength the speaker has not seen through, no event they have not heard of.
- **No invented lore.** The owner has rejected invented cosmology and metaphors before ("Vacant Court", "Dye & Silk"). Templates and the style guide say only what the state says, in plain words. Instruct the model the same way, and check its replies for names and facts not in the frame where you can.
- **Cost is the owner's.** Do not run the model voice against a paid key unless the owner has set it up and said so.
- **Speed.** A frame for one speaker should take a few milliseconds in a 1,000-person world. Nothing runs inside `step()`. A model call never blocks the game: the decision is known at once, and the line can arrive later.

## 5. The owner's answers that bind you

| Answer | What it means here |
|---|---|
| "AI keys are for dialogue (and a few cases to be decided)" | The model voice is the only place that may call a model |
| The simulation decides; the AI only voices | The model never chooses what is told, kept or bent, or the stance |
| Do not invent lore; ask | Plain words; questions about tone go to the owner |
| The player is not special; anyone reachable can be asked | Frames work between any two people. The asker is a person like any other |
| A hidden perception gift that catches glimpses of hidden strength (your doc 08 work) | A speaker's impression of the asker comes from `impressionOf`, not from the truth |
| A member who thinks well enough of their leader (80 or more) tells them in private (doc 05 §5.6) | One example of the general rule in V2: candour follows opinion |

## 6. Where your work meets the simulation agent's

| You need | Do this |
|---|---|
| Anything read-only from the world | Read it or call its functions directly |
| Talking to leave a mark on the world (a memory of being asked, a change of opinion, a secret out) | Write a request in `docs/voice-notes.md`; the simulation agent adds it as a general rule |
| A field on a person or a faction | Ask; keep working without it |
| The player's requests and offers, and councils answering them | Ask; the simulation agent builds them, you voice them |
| A change to the clock | Ask. `newsTick` is already wired (V0) |

## 7. Decisions and open questions for the owner

| # | Question | Recommendation |
|---|---|---|
| 1 | ~~Which provider and model for the model voice?~~ **Decided:** OpenRouter and NanoGPT, `z-ai/glm-5.3-flash`, through `src/ai` (doc 10). The spending cap is still open (doc 10 §8) | — |
| 2 | What tone? Plain modern English, or a period flavour? | Plain, short and in character. If you want a flavour, give a few sample lines and the style guide follows them |
| 3 | English only for now? | Yes, with every text in `data/content/voice.json` so it can be translated later |
| 4 | Should talking change the world (being asked about one's master is remembered; a secret told spreads)? | Yes, later, as general rules in the simulation |
| 5 | Should conversations between people the player never hears be voiced? | No: the model costs money and nobody would read them. Only what the player hears or reads |
