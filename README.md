# Fantasy Simulator: a simulation core

> [!IMPORTANT]
> **North star: a truly simulated world.** Organizations exist, but they are made of individuals with their own ideas, as in Dwarf Fortress. An aggressive faction can become peaceful if a peaceful leader is chosen. We build **conditions, not scripts**: no rule says what a kind of person or faction does; people act on their personality, goals, history and beliefs. The player has no special powers, and there is no free lunch.
>
> **Read [`docs/00-north-star.md`](docs/00-north-star.md) first**, then [`docs/17-building-on-the-core.md`](docs/17-building-on-the-core.md).

A deterministic world simulation **with no setting**, taken from a game project and stripped down so new projects can be built on it. It simulates people, households, factions, land, wealth, hidden laws and beliefs about them, news, journeys, bonds and conflict. A project brings what power is (a **ruleset**), what the world's hidden truths are (law templates), and its own words and look.

What comes with it:
- **The simulation** (`src/sim`): people born, married, trained and buried; councils that decide from their members' temperaments; succession, plots, coups, schisms; wars, raids and duels; knowledge from evidence only.
- **A seam for power** (`src/sim/rules.ts`) with a plain default ruleset (`src/rules/skill.ts`: Untrained to Grandmaster) and two example laws.
- **News and voice** (`src/sim/news`, `src/voice`): who saw what, how word travels; people answer as themselves, a language model only words it.
- **Engine** (`src/engine`): compressed saves, the same world in a browser, golden hashes.
- **Map** (`src/map`, ATLAS from the separate Map-Generator repository, never modified from here).
- **A plain app** (`src/ui`, `app`, `android`): map, our house, people, houses, chronicle, saves, settings; Android build through Capacitor.
- **A tuning dashboard** (`src/dashboard`): every number in `data/tuning/*.json`, with experiments run on unsaved values.

## Documents

| Document | What it covers |
|---|---|
| [`00-north-star.md`](docs/00-north-star.md) | The goal and the method, and the checklist every change must pass |
| [`02-simulation-architecture.md`](docs/02-simulation-architecture.md) | Layers, world model, time, determinism, agents, saves, tuning, performance |
| [`03-world-laws.md`](docs/03-world-laws.md) | Hidden laws: templates, generation, and how people come to believe things (measured) |
| [`04-map-requirements.md`](docs/04-map-requirements.md) | What the simulation needs from the map |
| [`05-simulation-core.md`](docs/05-simulation-core.md) | The running simulation: the year, people, economy, councils, succession, standing, conflict; whether worlds stay alive and whether behaviour comes from the people (measured) |
| [`06-people.md`](docs/06-people.md) | Temperament that life moves, wants and fears, journeys, seclusion |
| [`07`](docs/07-dashboard-brief.md), [`08`](docs/08-news-brief.md), [`09`](docs/09-voice-brief.md), [`11`](docs/11-engine-brief.md), [`13`](docs/13-fixes-brief.md), [`16`](docs/16-screens-brief.md) | Briefs for the dashboard, news, voice, engine, fixes and screens lanes |
| [`10-ai.md`](docs/10-ai.md) | The language model: keys, checks, cost |
| [`14-relationships.md`](docs/14-relationships.md) | What people feel for each other; masters, sworn kin, rivals |
| [`17-building-on-the-core.md`](docs/17-building-on-the-core.md) | **How to build a project on the core:** the ruleset seam, laws, tuning, content, screens |
| [`18-gameplay-review.md`](docs/18-gameplay-review.md) | Why the world feels flat: a measured review and a prioritised list of fixes |
| [`19-lines.md`](docs/19-lines.md) | The line engine: a bank of lines chosen by what is true for the reader, and drafting lines with a model |
| [`99-owner-questions.md`](docs/99-owner-questions.md) | Questions waiting for the owner |

## Commands

```bash
npm test                                   # all tests
npm run world -- "Crimson Winter" 300      # run a world: census, factions, great events
npm run equilibrium                        # do worlds stay alive?
npm run laws                               # hidden laws and who believes what (example ruleset)
npm run dashboard                          # the tuning dashboard on 127.0.0.1
npm run ui:build                           # build the plain app into build/app
npm run app:apk                            # Android debug APK
```

The full list is in [`CLAUDE.md`](CLAUDE.md). Requires Node.js 22.18 or newer (it runs the TypeScript in `src/` directly). The simulation has no runtime dependencies.

## Working with several agents

Agents can work here at once, each in its own lane. See [`AGENTS.md`](AGENTS.md).
