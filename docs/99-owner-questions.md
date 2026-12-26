# 99. Questions waiting for the owner

> **Status:** started fresh with the core (Dec 2026). The questions of the project this core came from were about its setting and stay with it; a few that are about the core itself are carried over (marked "carried"). Each says where it comes from and offers a suggestion. None blocks the work in hand.

## The core and its default

| # | Question | From | Suggestion |
|---|---|---|---|
| 1 | **Lifespan by rank.** The default lets rank extend life (60 years untrained, 3000 at the top), and the balance leans on it: with a flat 70 years, every family in "Crimson Winter" died out by year 100. Keep it as a knob each project sets, or re-tune the default for ordinary lives? | `17` §9 | Keep the knob; let each project set it, and re-tune the default only if a project wants ordinary lives |
| 2 | **The top ranks are not reached.** Under the default numbers no one passes Expert (rank 4) in 300 years (`npm run equilibrium`). Should the default reach its top within a few centuries? | `05` §8 | Leave it: it is a placeholder ruleset, and each project tunes its own |
| 3 | **Treasures in the core.** Rare treasures are a core mechanism that a ruleset opts into (`needsTreasure`). Keep them in the core, or move them to the rulesets that want them? | `17` §9 | Keep: journeys, wants and fights over them are general |
| 4 | **One ruleset per process.** Two worlds under different rulesets cannot step side by side in one process. Is that enough? | `17` §9 | Enough for a game |
| 5 | **A quirk in councils' fear.** A council that knows a lesser expert surely may take a faint rumour of a greater one for the truth, and fear less. Fix it in the core? | `05` §6.1 | Yes, later: the surer knowledge should hold unless the rumour is sure enough |
| 6 | **The agent lanes.** `AGENTS.md` keeps the old project's split of work between agents. Keep, merge or drop the lanes for the next project? | `AGENTS.md` | Keep until a new project says otherwise |

## People

| # | Question | From | Suggestion |
|---|---|---|---|
| 7 | Which wants should people act on next (revenge, heirs, safety)? | `06` §8 | Revenge and safety, as general mechanisms |
| 8 | Should fears change what people do (keeping the household home, seeking protection)? | `06` §8 | Yes, with the wants above |
| 9 | Should a master be chosen only within one's own house, or may a wandering expert take a disciple from anywhere? (carried) | `14` §8 | Within the house first; a wandering expert may take a disciple with no house |
| 10 | When elders elect a leader, should strength count most, or whom they like and trust? Today liking wins most elections. (carried) | `14` §8 | Keep liking; it makes elections differ from "the strongest" |
| 11 | Should equals ever give way to each other at a treasure? (carried) | `06` §3.5 | Only from a fuller mind: plans, fears |

## The voice and the app

| # | Question | From | Suggestion |
|---|---|---|---|
| 12 | A spending cap for the language model: lines per play session, or money a month? (carried) | `10` | A cap on lines per session in `data/tuning/voice.json` |
| 13 | Which are the "few cases to be decided" for the AI besides dialogue? (carried) | `10` | Wait until a project's voice is in play |
| 14 | Should dialogue be on by default (it needs a key and a connection), or off with templated lines until the player turns it on? (carried) | `09` | Off by default; the app works offline |
| 15 | The map keeps its own look (`parchment`). Keep it as the core's default, or pick a plainer style? | `04`, `src/map/map-view.ts` | Keep; a project changes one line |
