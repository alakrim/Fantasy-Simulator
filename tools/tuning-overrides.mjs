// Unsaved tuning values for one run (the dashboard, docs/07 §4). When the
// environment variable SIM_TUNING_OVERRIDES names a JSON file shaped
//
//   { "sim": { "seclusion.atWar": 30 }, "skill": { "trial.need": 50 } }
//
// those values replace the saved ones in data/tuning/<file>.json for this process
// only. The files on disk are never touched. Unknown files or ids, and values that
// are not integers, throw: a typo must not pass silently as the saved value.

export const TUNING_FILES = ['sim', 'skill', 'laws', 'news', 'voice'];
export const OVERRIDES_ENV = 'SIM_TUNING_OVERRIDES';

// Only in Node, and only when the variable is set: a browser has no process and reads no files.
const path = typeof process !== 'undefined' ? process.env?.[OVERRIDES_ENV] : undefined;
const overrides = path ? JSON.parse(process.getBuiltinModule('node:fs').readFileSync(path, 'utf8')) : {};
for (const name of Object.keys(overrides)) if (!TUNING_FILES.includes(name)) throw new Error(`tuning override: unknown file "${name}" (use: ${TUNING_FILES.join(', ')})`);

/** A parsed tuning file with this run's overrides applied to its values. */
export function withOverrides(name, file) {
  const o = overrides[name];
  if (!o) return file;
  const params = { ...file.params };
  for (const [id, value] of Object.entries(o)) {
    if (!params[id]) throw new Error(`tuning override: unknown id "${name}.${id}"`);
    if (!Number.isInteger(value)) throw new Error(`tuning override: "${name}.${id}" must be an integer, got ${JSON.stringify(value)}`);
    params[id] = { ...params[id], value };
  }
  return { ...file, params };
}
