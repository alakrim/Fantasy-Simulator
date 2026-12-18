// E1: Golden hashes, part by part (docs/11-engine-brief.md §2 E1).
//
// Runs fixed seeds and computes per-year hashes for each part of the world state:
// people, factions, counties, treasures, chronicle, news (plus the full yearly world hash).
// Read-only on the world: never mutates state.
//
//   npm run engine:golden                (checks against tools/engine/golden.json, or creates it if missing)
//   npm run engine:golden -- --check     (compares against golden.json; exits 1 if any seed differs)
//   npm run engine:golden -- --update    (re-records tools/engine/golden.json)

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';
import { createWorld } from '../../src/sim/world.ts';
import { step, TICKS_PER_YEAR } from '../../src/sim/step.ts';
import { DEFAULT_SIM_TUNING as T } from '../../src/sim/tuning.ts';
import { hashString } from '../../src/sim/util.ts';
import { newsDigest } from '../../src/sim/news/index.ts';
import type { World } from '../../src/sim/types.ts';

export const GOLDEN_SEEDS = ['Crimson Winter', 'Jade Moon', 'Ashen Peak', 'Moon Crane'] as const;
export const GOLDEN_YEARS = 150;
export const PARTS = ['people', 'factions', 'counties', 'treasures', 'chronicle', 'news'] as const;
export type PartName = (typeof PARTS)[number];

export interface YearHashes {
  world: string;
  people: string;
  factions: string;
  counties: string;
  treasures: string;
  chronicle: string;
  news: string;
}

export interface GoldenFile {
  version: number;
  years: number;
  seeds: string[];
  parts: string[];
  data: Record<string, YearHashes[]>;
}

const GOLDEN_PATH = new URL('./golden.json', import.meta.url);

/** Hash each independent part of `w` without mutating any state. */
export function hashWorldParts(w: World, prevChronicleLen: number, prevChronicleHash: string): YearHashes {
  const peopleStr = `${w.people.length}#${w.living
    .map(
      (p) =>
        `${p.id}:${p.died}:${p.faction}:${p.county}:${p.rank}.${p.level}.${p.progress}:${p.spouse}:${p.dissent}:${p.memories.length}${
          p.journey ? `:${p.journey.to}.${p.journey.back ? 1 : 0}.${p.journey.next}.${p.journey.road}.${p.journey.tries}` : ''
        }${p.secluded ? `:s${p.secluded.why[0]}${p.secluded.until}` : ''}${p.woundedUntil ? `:w${p.woundedUntil}` : ''}${p.arts ? `:a${p.arts}` : ''}`,
    )
    .join('|')}`;

  const factionsStr = w.factions
    .map(
      (f) =>
        `${f.id}:${f.ended}:${f.leader}:${f.seat}:${f.wealth}:${f.grain}:${f.archivist}:${f.shortage ? 1 : 0}:${f.provision ?? 0}:${Object.keys(f.relations)
          .map(Number)
          .sort((a, b) => a - b)
          .map((k) => {
            const r = f.relations[k];
            return `${k}=${r.value}${r.war ? 'w' : ''}${r.alliance ? 'a' : ''}${r.marriages ? `m${r.marriages}` : ''}`;
          })
          .join(',')}`,
    )
    .join('|');

  const countiesStr = w.counties.map((c) => `${c.owner}:${c.populace}:${c.unrest}:${c.steward}`).join('|');

  const treasuresStr = `${(w.treasures ?? [])
    .map((tr) => `${tr.id}:${tr.county}:${tr.holder}:${tr.keeper}:${tr.used ? 1 : 0}`)
    .join('|')}`;

  // Hash chronicle incrementally year by year so 150 years stays O(events).
  const newEvents: string[] = [];
  for (let i = prevChronicleLen; i < w.chronicle.length; i++) {
    const e = w.chronicle[i];
    newEvents.push(`${i}:${e.year}.${e.term}:${e.kind}:${e.county}:${e.notability}:${e.people.join('.')}:${e.factions.join('.')}`);
  }
  const chronicleHash = hashString(`${prevChronicleHash}#${w.chronicle.length}#${newEvents.join('|')}`);

  return {
    world: w.hashes[w.hashes.length - 1] ?? '',
    people: hashString(peopleStr),
    factions: hashString(factionsStr),
    counties: hashString(countiesStr),
    treasures: hashString(treasuresStr),
    chronicle: chronicleHash,
    news: newsDigest(w),
  };
}

/** Run one seed for `years` years and return per-year hashes for every part. */
export function runSeedParts(seed: string, years: number): YearHashes[] {
  const w = createWorld(seed, { tuning: T });
  const out: YearHashes[] = [];
  let prevChronLen = 0;
  let prevChronHash = '00000000';

  for (let y = 0; y < years; y++) {
    for (let x = 0; x < TICKS_PER_YEAR; x++) step(w, T);
    const h = hashWorldParts(w, prevChronLen, prevChronHash);
    prevChronLen = w.chronicle.length;
    prevChronHash = h.chronicle;
    out.push(h);
  }
  return out;
}

export interface SeedDiff {
  seed: string;
  same: boolean;
  firstYear: number; // 1-based year, or -1 if same
  firstParts: PartName[];
  byPart: Partial<Record<PartName, number>>;
  worldFirstYear: number;
}

export function compareSeed(seed: string, expected: YearHashes[], actual: YearHashes[]): SeedDiff {
  const len = Math.min(expected.length, actual.length);
  const byPart: Partial<Record<PartName, number>> = {};
  let worldFirstYear = -1;

  for (let i = 0; i < len; i++) {
    const yearNum = i + 1;
    if (worldFirstYear < 0 && expected[i].world !== actual[i].world) worldFirstYear = yearNum;
    for (const part of PARTS) {
      if (byPart[part] === undefined && expected[i][part] !== actual[i][part]) {
        byPart[part] = yearNum;
      }
    }
  }

  let firstYear = -1;
  for (const part of PARTS) {
    const y = byPart[part];
    if (y !== undefined && (firstYear < 0 || y < firstYear)) firstYear = y;
  }
  const firstParts = firstYear >= 0 ? PARTS.filter((p) => byPart[p] === firstYear) : [];
  const same = firstYear < 0 && worldFirstYear < 0;
  return { seed, same, firstYear, firstParts, byPart, worldFirstYear };
}

function formatDiffLine(d: SeedDiff): string {
  if (d.same) return `${d.seed}: same`;
  if (d.firstYear < 0) return `${d.seed}: world hash first differs in year ${d.worldFirstYear}`;
  const later = PARTS.filter((p) => d.byPart[p] !== undefined && d.byPart[p]! > d.firstYear)
    .sort((a, b) => d.byPart[a]! - d.byPart[b]!)
    .map((p) => `${p} from year ${d.byPart[p]}`);
  const extra = later.length > 0 ? ` (${later.join(', ')})` : '';
  return `${d.seed}: first differs in year ${d.firstYear}, in ${d.firstParts.join(', ')}${extra}`;
}

function formatGoldenJson(payload: GoldenFile): string {
  const lines: string[] = [
    '{',
    `  "version": ${payload.version},`,
    `  "years": ${payload.years},`,
    `  "seeds": ${JSON.stringify(payload.seeds)},`,
    `  "parts": ${JSON.stringify(payload.parts)},`,
    '  "data": {',
  ];
  const entries = Object.entries(payload.data);
  entries.forEach(([seed, arr], si) => {
    lines.push(`    ${JSON.stringify(seed)}: [`);
    arr.forEach((h, i) => {
      lines.push(`      ${JSON.stringify(h)}${i + 1 < arr.length ? ',' : ''}`);
    });
    lines.push(`    ]${si + 1 < entries.length ? ',' : ''}`);
  });
  lines.push('  }', '}', '');
  return lines.join('\n');
}

const isMain = process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop()!);
if (isMain) {
  const args = process.argv.slice(2);
  const doUpdate = args.includes('--update');
  const doCheck = args.includes('--check');
  const numArg = args.find((a) => !a.startsWith('--') && /^\d+$/.test(a));

  const t0 = performance.now();

  if (doUpdate || (!doCheck && !existsSync(GOLDEN_PATH))) {
    const years = numArg ? Number(numArg) : GOLDEN_YEARS;
    const data: Record<string, YearHashes[]> = {};
    for (const seed of GOLDEN_SEEDS) {
      data[seed] = runSeedParts(seed, years);
    }
    const payload: GoldenFile = {
      version: 1,
      years,
      seeds: [...GOLDEN_SEEDS],
      parts: [...PARTS],
      data,
    };
    writeFileSync(GOLDEN_PATH, formatGoldenJson(payload), 'utf8');
    const sec = ((performance.now() - t0) / 1000).toFixed(1);
    console.log(`### Golden hashes recorded (${GOLDEN_SEEDS.length} seeds, ${years} years in ${sec}s)\n`);
    console.log('| Seed | Final world hash | People | Factions | Counties | Treasures | Chronicle | News |');
    console.log('|---|---|---|---|---|---|---|---|');
    for (const seed of GOLDEN_SEEDS) {
      const last = data[seed][data[seed].length - 1];
      console.log(`| ${seed} | \`${last.world}\` | \`${last.people}\` | \`${last.factions}\` | \`${last.counties}\` | \`${last.treasures}\` | \`${last.chronicle}\` | \`${last.news}\` |`);
    }
  } else {
    if (!existsSync(GOLDEN_PATH)) {
      console.error('Missing tools/engine/golden.json. Run `npm run engine:golden -- --update` first.');
      process.exit(1);
    }
    const golden = JSON.parse(readFileSync(GOLDEN_PATH, 'utf8')) as GoldenFile;
    const years = numArg ? Math.min(golden.years, Number(numArg)) : golden.years;
    const diffs: SeedDiff[] = [];

    for (const seed of golden.seeds) {
      const actual = runSeedParts(seed, years);
      diffs.push(compareSeed(seed, golden.data[seed].slice(0, years), actual));
    }

    const sec = ((performance.now() - t0) / 1000).toFixed(1);
    const anyDiff = diffs.some((d) => !d.same);

    console.log(`### Golden hash check (${golden.seeds.length} seeds, ${years} years in ${sec}s)\n`);
    console.log('| Seed | Result | First year | First differing part(s) |');
    console.log('|---|---|---:|---|');
    for (const d of diffs) {
      const yr = d.same ? '—' : d.firstYear >= 0 ? String(d.firstYear) : String(d.worldFirstYear);
      const parts = d.same ? '—' : d.firstParts.length > 0 ? d.firstParts.join(', ') : 'world';
      console.log(`| ${d.seed} | ${d.same ? 'same' : 'DIFFERS'} | ${yr} | ${parts} |`);
    }
    console.log('');
    for (const d of diffs) console.log(`- ${formatDiffLine(d)}`);

    if (anyDiff) process.exit(1);
  }
}
