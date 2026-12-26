# 16: Brief for the screens agent

> **Status:** Draft 2 (15 Dec), by the simulation agent. 15 Dec: how a game begins (§1.1, the owner's answer to Q1) and how to build the APK (§4).
> Draft 1 (14 Dec): The owner works with you directly on layout, art, UI and UX: this brief sets no style and no screen list. It says what the game can give a screen, what it can't give yet, and the few rules that keep the world honest.
> **Read first:** `00-north-star.md`, your lane in `AGENTS.md`, then this. The read contract is `src/contracts/screens.ts`; the map's is `src/contracts/map.ts`.

---

## 1. What exists

| Part | Where | What it gives you |
|---|---|---|
| The world | `createWorld(seed, { geography? })` in `src/sim/world.ts` | A new world from a seed. Without a geography it uses the placeholder land. |
| The clock | `step(w)` in `src/sim/step.ts` | One tick: a tick, 10 days; 36 make a year. About 1 ms a tick at today's size (`npm run smoothness`). `runYears(w, n)` runs whole years. |
| Saves | `saveWorld(w)` and `loadWorld(text)`; compressed: `saveCompressed(w)` and `loadCompressed(bytes)`, with `bytesToBase64` and `base64ToBytes` for text storage; `autosaveDue(w)`, all in `src/engine/save.ts` | A string or gzip bytes, and the same world back. The app's save slots hold the compressed form (`docs/11` E5, built 16 Dec). |
| What a house knows | `src/sim/views.ts` | `rosterOf`, `peopleKnownTo`, `personView`, `houseView`, `housesKnownTo`. Types in `src/contracts/screens.ts`. |
| The map | `projectFor(w, house)` in `src/sim/projection.ts` | What the map draws for that house: owners, fog, settlements, travellers, omens, layers. The map agent draws it (`src/map`). |
| What was heard | `heardBy(w, house)` in `src/sim/projection.ts` | News as it reached the house, newest first: what it is, where, who, how sure, and from whom. It can be wrong. |
| Speech | `src/voice` | What a person will say when asked, and the words. Templates work offline; the model voice is optional (`docs/09`, `docs/10`). |

Every view takes a house id and works for any house. The player's house is a house like the others.

### 1.1 How a game begins (owner, 15 Dec)

A new world gets a random seed. The world runs `start.years` years (100) before the player arrives, so their house has a past. Then the seed decides which family they belong to: one of the living families with at least `start.minMembers` people. The family's story is told from its own record: its heads, wars, battles, land, a few great moments, its strongest, and where it stands today.

| Call (`src/sim/start.ts`) | Gives |
|---|---|
| `prehistory(w)` | Runs the years before the player arrives, one at a time, so a screen can show progress |
| `startingHouse(w)` | The house the seed decides |
| `houseStory(w, house)` | `HouseStory`: a few plain sentences (words in `data/content/story.json`) |

In the app: `GameSession.beginWorld(seed, onYear)` does all three; the story screen shows the result, and the House tab keeps it as "Our Story".

## 2. What isn't built yet

- **Player acts.** There is no way yet for the player to do anything: no orders, no asking, no marrying off, no going to war. They come as the simulation's acts (`docs/14` B5), the same calls any head of a house uses. Until then a build can only watch.
- **`isPlayer`.** Setting it on a house stops that house's council from deciding (`factionDecisions`), and until acts exist nothing decides for it. To follow a house now, pass its id to the views and leave `isPlayer` alone.
- **Merchants and caravans.** Not simulated: nothing is designed for them yet. Don't show trade or prices yet.
- **The real map.** It's coming from the map agent. Until then the world runs on placeholder land.

## 3. The rules that matter

1. **Show what the house knows.** Read through the views, the projection and `heardBy`. `w.people`, `w.factions` and `w.chronicle` hold the truth, including what nobody in the house could know. They're fine for a debug screen the owner asks for, never for play.
2. **Write nothing into the world.** A screen reads. When acts exist, a screen calls an act and the simulation does the rest. Loading a save replaces the world; it never patches it.
3. **No numbers the house doesn't have.** A rank comes with how sure the house is and where it heard it (`RankAsKnown`). Odds and hidden laws are never shown.
4. **Offline.** No network in the game, except the optional model voice through `src/voice`. No keys in the app.
5. **The world is deterministic.** Step it on a timer or on a tap, never on frame time inside a tick, and never pass it `Math.random`.

## 4. Building the app

Stack decided: TypeScript and Capacitor (`docs/02` §1). The shell (`android/`, `capacitor.config.*`, `app/`) is in your lane. `npm run ui:build` turns the app into plain browser modules in `build/app/`. Never commit an APK, a key store or build output.

**The APK** (first built 15 Dec):

| Needs | Version |
|---|---|
| Capacitor (`@capacitor/core`, `@capacitor/android`, `@capacitor/cli`) | 8.7.1. Capacitor 9 needs Node 24 |
| JDK | 21 |
| Android SDK | platform 36 and build-tools 36.0.0, at `ANDROID_HOME` or in `android/local.properties` (`sdk.dir=…`) |

```bash
npm run app:apk    # build the web app, copy it into android/, and build a debug APK
```

The APK lands in `android/app/build/outputs/apk/debug/app-debug.apk`. It is signed with the debug key: fine for installing by hand, not for a store. The web view must read JSON modules (`import … with { type: 'json' }`), which Android System WebView has had since version 123 (2024).

## 5. Asking for more

If a screen needs something a view doesn't give, write it in `docs/ui-notes.md` under "Requests to the simulation side". Say what the screen shows and why. The simulation agent adds it to the views and the contract, without showing what the house couldn't know. Bump `SCREENS_VERSION` when the contract changes.

## 6. Questions for the owner

1. ~~Which house does the player start as in the first build, and is that chosen on a screen or by the seed?~~ **Answered (15 Dec):** a random seed, and the seeded world decides the family, then tells its story briefly (§1.1).
2. ~~Should the first build on a phone be "watch the world"…?~~ **Answered (15 Dec):** yes; the first APK is that.
