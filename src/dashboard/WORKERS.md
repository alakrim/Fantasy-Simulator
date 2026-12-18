# Guide for AI Workers: Adding New Controls to the Tuning Dashboard

You **never** need to edit dashboard code to expose a new balance number, probability, or experiment. The dashboard reads `data/tuning/*.json` and `tools/experiments.json` dynamically.

## 1. Add a new number or probability (one line in `data/tuning/*.json`)

Add an entry under `"params"` in the appropriate file (`sim.json`, `skill.json`, `laws.json`, `news.json` or `voice.json`; a project that adds a ruleset adds its own file in `src/sim/tuning.ts` and `tools/tuning-overrides.mjs`):

```json
"encounter.ambushChance": {
  "label": "Chance a caravan meets bandits on a wild road",
  "value": 8,
  "min": 0,
  "max": 100,
  "unit": "%",
  "status": "placeholder"
}
```

### Probability scales the dashboard formats automatically

Use whole integers only (`AGENTS.md` determinism rule). Set `"unit"` to get automatic live percentage and `~1 in N` odds readouts and inclusion in the **Probabilities** filter:

| Scale | `"unit"` | Example `"value"` | Live dashboard readout |
|---|---|---|---|
| Percent (0–100) | `"%"` | `12` | `12% · ~1 in 8` |
| Permille (0–1000) | `"permille"` | `6` | `0.6% · ~1 in 167` |
| Out of N (e.g. 20) | `"in 20"` (or `"(in 20)"` in `label`) | `3` | `15% · 3 in 20` |
| Speed multiplier (×100) | `"x100"` (or `"(x100)"` in `label`) | `160` | `1.60×` |

### Percentage distributions that add up to 100%

If every parameter in a prefix group (for example `gift.depth.1` through `gift.depth.5` in `skill.json`) has `"unit": "%"`, `min >= 0`, `max <= 100`, and saved values summing to `100`, the dashboard automatically displays a live **`Shares total: 100%`** indicator on that group header and warns if edits move the total off `100%`.

### Optional fields supported by the dashboard

- `"hint"` (or `"note"`): a short extra line explaining what raising or lowering the number does in plain words.
- `"group"`: custom section name (by default, parameters group by the prefix before the first `.`).
- `"hidden": true`: marks a hidden world law (visible to the developer, never shown to the player).
- `"status"`: `"placeholder"`, `"tuned"`, or `"calibrated"`.

## 2. Add a brand-new `data/tuning/<system>.json` file

1. Create `data/tuning/<system>.json` with `{ "system", "title", "doc", "params": { ... } }`. The dashboard auto-discovers any new `*.json` file in `data/tuning/`.
2. Add `"<system>"` to `TUNING_FILES` in `tools/tuning-overrides.mjs` so unsaved dashboard edits reach experiment and world child processes.

## 3. Add a new experiment

Add an entry to `tools/experiments.json` (checked by `tests/experiments.test.mjs`). The dashboard builds its argument fields and Saved-vs-Changed comparison page automatically.

## 4. Validate and generate a one-click link for the owner

```bash
npm run dashboard:check    # validates every tuning file, probability, and experiment
npm run dashboard:export   # exports a single self-contained HTML dashboard snapshot
npm run dashboard          # starts the live local dashboard (auto-opens browser)
```
