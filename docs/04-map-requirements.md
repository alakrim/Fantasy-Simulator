# 04: What the game needs from the map

> **Status:** Draft 1, written by the simulation side for the agent working on the map. The owner approves changes. 14 Dec: §7.1 says how the map wires into the game.
> **Read first:** `00-north-star.md` (the goal), `AGENTS.md` (what you may and may not touch), then this document.
> **The contract in code:** `src/contracts/map.ts`. This document explains it; the file is the source of truth.
> **Renderer:** ATLAS, from the `Map-Generator` repository (`02` §10).

---

## 0. The map's job, in one paragraph

The player spends most of the game on the map, so the map carries most of the game's feel. It must make a living world **visible**: who holds what, who is moving where, where something great is happening, and how little the player's family actually knows. But the map is **a view, not a mind**. It owns the land itself (mountains, rivers, coasts, the county borders) and nothing that changes. Ownership, people, armies, minerals, knowledge and events all belong to the simulation. The map draws what it is told and reports what the player touched.

## 1. Division of labour

| | Owner | Flows |
|---|---|---|
| **The land:** heightfield, biomes, rivers, coasts, the county partition, regions, landmarks | Map generator | Once per world, as a `Geography` (§2) |
| **Everything that changes:** owners, factions, settlements' state, minerals, people, movements, events, what the player knows | Simulation | Every tick, as a `MapProjection` (§3) |
| **What the player touched** | Map | As `MapEvent`s (§4); the game decides what they mean |

Code lives in two places:
- **Map-Generator (ATLAS)**: generator and renderer improvements. Whether the map agent works there is the owner's call. Nothing in this repository changes Map-Generator; it is consumed as a pinned build (`vendor/atlas/`).
- **This repository, `src/map/`**: the integration layer. It turns a `Geography` into what ATLAS needs, applies `MapProjection`s, and emits `MapEvent`s.

## 2. Geography: what the simulation needs from the land

The simulation needs a **county graph with terrain facts**, as integers, once per world. Exact types: `Geography`, `County`, `Edge`, `Region` and `Landmark` in `src/contracts/map.ts`.

### 2.1 Counties

- **The unit of territory**, as in Crusader Kings. The playable world (`02` §3) is one **province** of about **75 land counties**, grouped in three **circuits** (regions) of about 25. Make both counts generator options, and keep larger worlds (up to about 300 counties) possible for later.
- **The partition is fixed for the life of the world.** Ownership changes recolour counties; they never redraw or renumber them. Today ATLAS derives provinces from rank anchors, and `provinceMap` is a `Uint8Array` (at most 255). Both must change: counties must not depend on who owns them, and ids need at least 16 bits.
- **Stable ids**, `0..n-1`, in a deterministic order (for example, sorted by centre point).
- **Shapes follow the land.** Mountain ranges, big rivers and coasts are natural borders. Counties are smaller in fertile lowlands and larger in mountains, deserts and tundra.
- **Every county fact the simulation uses is an integer** (see `County`): mean elevation in metres, relief class, dominant biome and biome mix in percent, temperature, moisture, fertility, forest, minerals (0 to 100), coastal, river size, lake, landmarks.

How the simulation uses them, so you know what matters:

| Fact | Used for |
|---|---|
| fertility, area, river, coastal | How many common people a county feeds: taxes, grain, recruits |
| forest, minerals | Timber, ore, wealth |
| relief, elevation, landmarks | Where minerals lie, defence in war |
| temperature, moisture, biome | Harvest seasons, hardship |
| edges and their `days` | Travel, trade, armies, how far news and rumour spread, who counts as a neighbour |

### 2.2 Edges (adjacency)

- An edge joins two counties you can travel between directly. Edges are undirected, with `a < b`, sorted by `(a, b)`.
- Kinds: `land`, `river` (the border is a river; easier along it, harder across it), `pass` (crosses a range through a pass), and `sea` (joins coastal counties across water).
- `days` is whole days on foot for a common (at least 1), from distance and terrain. The simulation scales it for trained people, armies and boats.
- **The graph must be connected** across every landmass. Islands are joined by `sea` edges.

### 2.3 Regions and landmarks

- **Regions** are the circuits: geographic groupings of about 25 counties (a basin, a range, a stretch of coast, an island). They are not political. They give the player names to think with, and the simulation uses them for things like "room at the top", which is counted per region (`03` §3.1).
- **Landmarks** are named natural features with a position and a county: peaks, waterfalls, gorges, caves, hot springs, lakes, volcanoes, ancient forests, cliffs, islands and passes. The simulation decides what they mean; the map only says where they are.

### 2.4 Names

Use **seeded placeholder names** (a syllable generator is fine) and mark them as placeholders. The owner may supply name lists later. Don't write lore.

### 2.5 Determinism (non-negotiable)

- `generateGeography(seed, options)` must give **the same `Geography` for the same seed and options, every time, on every device**: Node, Chrome, Android WebView and iOS WKWebView.
- **No `Math.random`.** Use the seed.
- **Rendering may use any floating-point math. Generation must not depend on engine-specific results.** `+ − × ÷` and `Math.sqrt` are exactly reproducible in JavaScript. `Math.sin`, `cos`, `exp`, `pow`, `log` and `atan2` are not guaranteed to be identical across engines, and ATLAS's terrain generator currently uses them about 60 times. Either replace them in the generation path with deterministic implementations (lookup tables or polynomials using only `+ − × ÷`), or quantize so hard that engine differences cannot change any integer in the output. Then prove it (§6).
- **Integers only** in the `Geography`. Coordinates are grid cells.
- **It must run headless in Node**, with no DOM, canvas or WebGL. The simulation's tests and world-runs use real geography.
- Every saved game also stores its `Geography`, so an old save never changes when the generator improves. `generator` names the version.

### 2.6 Budgets

- Generation: under 2 seconds on a mid-range phone, and under 1 second in Node on a laptop.
- `Geography` without `raster`: under 200 KB as JSON.

## 3. Projection: what the simulation sends to draw

`MapProjection` in `src/contracts/map.ts`. One arrives every tick while time runs; most fields change rarely.

| Field | What to draw |
|---|---|
| `owners`, `factions` | **Political mode**: each county filled with its owner's colour; borders between owners strong, borders between counties faint. The player's faction is marked. Seats are marked. |
| `relations` | **Relations mode**: relative to the selected faction (war, feud, alliance, vassal, marriage, truce, trade) |
| `settlements` | Cities, towns, villages, order halls, fortresses, markets and ruins, sized by population |
| `movers` | Armies, envoys, caravans, travellers, lone trained people and refugees, animated along their path from county to county. Up to about 50 at once. |
| `omens` | Visible signs of something happening: a rise in rank, a great one's death, a battle, a wonder, a disaster, a festival (`rise`, `death_of_a_great`, `battle`, `wonder`, `disaster`, `festival`). A project decides how each looks |
| `knowledge` | **Fog of knowledge**, per county: 0 unknown (black or blank parchment), 1 rumoured (faint, no detail), 2 known (normal), 3 watched now (vivid). This is what the player's family knows, not what the camera can see. |
| `layers` | **Game-defined map modes**: one value per county, a palette and a legend. The map draws any layer without knowing its meaning, so the game can add modes (influence, Face, known minerals, root lineages, rumour reach) without map code. |
| `term` | The season: snow in winter, blossom in spring, golden fields in autumn, from the 24 solar terms |
| `focus` | Fly the camera to a county, for example when the chronicle says "click to see" |
| `heard` | Optional. What the player's family heard lately, newest first: reports and rumours, each with a county as heard. The map may mark those counties or list them; it can ignore them. They may be wrong |

Rules:
- **The projection only ever contains what the player's family knows.** The simulation filters it before sending. The renderer must not try to reveal more, and it must never ask the simulation for more. (ATLAS's README notes that its visited-only mode hides data on screen but not in exports. That is fine here: secrets never reach the map.)
- **Applying a projection must be fast**: under 5 ms for a tick in which only movers progress, and under 16 ms when owners change. Recolouring counties must not regenerate terrain.
- The projection is **idempotent**: applying the same one twice changes nothing, and any projection can be applied after any other (after loading a save, for example).

## 4. Events: what the map reports

`MapEvent` in `src/contracts/map.ts`: county tap, county long-press, settlement tap, mover tap, a pick (when the game asks the player to choose a county, such as an envoy's destination), and the camera's zoom tier when it settles. The map **decides nothing**: no movement rules, no combat, no travel time beyond the geography's `days`. Highlighting (for example, "counties within 10 days") arrives from the game as a layer.

## 5. Look and feel

The owner's direction: **map-first, heavily polished**, with Football Manager-like screens around it and small animations.
- **Style:** the map's own style (`parchment`, `MAP_STYLE` in `src/map/map-view.ts`) as the default; a project may change it.
- **Zoom tiers:** region names when far out, county names in the middle, settlements and landmarks close in. Labels never collide.
- **Touch first:** tap targets of at least 44 points, smooth pinch, pan and long-press, and nothing that depends on hover.
- **A living map:** gentle idle motion (clouds, water, movers). Omens should be readable at a glance from the regional zoom.
- **Phone performance** (`02` §1.1): 60 fps on a mid-range Android phone from about 2021, never below 30 on the low tier. Quality tiers switch automatically. The map pauses when a management screen covers it. Under 300 MB of memory. First frame within 3 seconds of opening a world.
- **Offline.** No network calls and no AI calls from the map.

## 6. Milestones and acceptance tests

Each milestone ends with a demo page, tests in `tests/map/` that `npm test` runs, and notes in `docs/map-notes.md`.

| # | Deliverable | Accepted when |
|---|---|---|
| **M1** | Headless `generateGeography(seed, options)` returning a `Geography` | (a) The same seed gives the same JSON, and the hashes of three seeds are pinned in a test. (b) Every number is an integer. (c) The county count is within the requested range. (d) Edges are symmetric, sorted and connect every county. (e) Ids are `0..n-1`. (f) It runs in Node with no DOM. (g) The same pinned hashes match in a headless Chromium run (Playwright is available). |
| **M2** | Render a world from `Geography` + `MapProjection`, political mode | Changing `owners` recolours counties without regenerating terrain, in under 16 ms on desktop. County taps emit `countyTap` with the right id, and this is tested at several zoom levels. |
| **M3** | Fog of knowledge and generic layers | All four knowledge levels are distinct. Any `MapLayer` draws with its legend. Switching layers takes under 16 ms. |
| **M4** | Movers, omens and seasons | 50 movers animate along their paths. Each omen kind is recognisable. The season follows `term`. |
| **M5** | Phone test (`02` §1.1) | Frame times, memory and first-frame time measured on a real mid-range Android phone, with numbers written in `docs/map-notes.md` |

Until M1 lands, the simulation runs on a crude placeholder generator with the same contract (`src/sim/geo/placeholder.ts`). When yours passes M1, the simulation switches to it, and nothing else changes.

## 7. What the map must never do

- **Never invent** factions, people, relations, events, settlements or lore. This is ATLAS's own Zero-Invention Charter, and it is this game's rule too.
- **Never see or show the true world laws** (`03`), or anything else the player's family does not know.
- **Never decide** anything in the simulation, and never write simulation state.
- **Never call the network or an AI model.**
- **Never change the contract on its own.** Propose changes in `docs/map-notes.md`.

## 7.1 Wiring it into the game: the basics (14 Dec)

| Step | Call | Note |
|---|---|---|
| Land in | `createWorld(seed, { geography })` (`src/sim/world.ts`) | Once per world. The same seed and the same geography give the same world. `tests/sim-geo.test.ts` shows the checks the placeholder passes; yours should pass them too. |
| Time | `step(w)` (`src/sim/step.ts`) | One tick, a tick; 36 a year. The game loop is the screens agent's (`docs/16`); the map redraws after a tick. |
| What to draw | `projectFor(w, house)` (`src/sim/projection.ts`) | Any house id. It holds only what that house knows. |
| Who moves | `movers` | Today only people on journeys (`kind: 'traveller'`). Armies, envoys and caravans don't move as movers yet; merchants aren't simulated. Draw what comes, invent nothing. |
| What happens | `omens`, `heard` | Great rises in rank and deaths, battles; and news as heard, which may be wrong. |
| Taps out | `MapEvent` | The screens decide what a tap means. Player acts aren't built yet (`docs/14` B5). |

The map draws on the screens agent's screens: agree with them in your notes how the map mounts in the app. Your lane stays `src/map`; theirs is the app around it.

## 8. Open questions for the owner

1. **World size:** `02` §3 sets one province of about 75 counties. Is that still right for the first playable, or should it be bigger?
2. **Seas:** should sea travel exist in v1, or should the first worlds be one landmass?
3. **Names:** placeholder syllable names for now, or will you provide name lists (Chinese-inspired place names)?
