// Pure, deterministic formatting helpers for the screens (no DOM).
// They word what a house knows in plain English: no lore, and no hidden simulation numbers.
// Rank names come from the active ruleset (src/sim/rules.ts), so a project's own ranks show here.

import type { EdgeKind, HeardItem, Knowledge, Omen, ProjectedSettlement, RelationKind } from '../contracts/map.ts';
import type { Band, Feelings, HouseView, RankAsKnown, Role, TieKind, TraitName } from '../contracts/screens.ts';
import { rankName } from '../sim/rules.ts';

/** The year in 24ths (`MapProjection.term`) as a plain part of a season. */
const SEASONS = ['spring', 'summer', 'autumn', 'winter'] as const;
const PARTS = ['early', 'early', 'mid', 'mid', 'late', 'late'] as const;

/** "early spring", "mid winter"… for a term 0..23 (wraps). */
export function seasonName(term: number): string {
  const t = ((Math.floor(term) % 24) + 24) % 24;
  return `${PARTS[t % 6]} ${SEASONS[Math.floor(t / 6)]}`;
}

/** "Year 12, early spring". */
export function dateLabel(year: number, term: number): string {
  return `Year ${year}, ${seasonName(term)}`;
}

export const BAND_WORDS: readonly string[] = ['very low', 'low', 'middling', 'high', 'very high'];

export const TRAIT_LABELS: Record<TraitName, string> = {
  ambition: 'Ambition',
  pride: 'Pride',
  prudence: 'Prudence',
  ruthlessness: 'Ruthlessness',
  loyalty: 'Loyalty',
  greed: 'Greed',
  guile: 'Guile',
  zeal: 'Zeal',
};

export const ROLE_LABELS: Record<Role, string> = {
  head: 'Head',
  'stand-in': 'Stand-in',
  heir: 'Heir',
  steward: 'Steward',
  archivist: 'Archivist',
  member: 'Member',
};

export const TIE_LABELS: Record<TieKind, string> = {
  spouse: 'Spouse',
  parent: 'Parent',
  child: 'Child',
  sibling: 'Sibling',
  master: 'Master',
  disciple: 'Disciple',
  sworn: 'Sworn kin',
  friend: 'Friend',
  rival: 'Rival',
  enemy: 'Enemy',
};

export const RELATION_LABELS: Record<RelationKind, string> = {
  war: 'At war',
  feud: 'Feud',
  alliance: 'Allied',
  vassal: 'Vassal',
  marriage: 'Marriage tie',
  truce: 'Truce',
  trade: 'Trade',
};

export const HOUSE_KIND_LABELS: Record<HouseView['kind'], string> = {
  family: 'Family',
  order: 'Order',
  company: 'Company',
};

export const SUCCESSION_LABELS: Record<NonNullable<HouseView['succession']>, string> = {
  strongest: 'The strongest',
  heir: 'A named heir',
  council: 'An elders\' vote',
  eldest: 'The eldest of the blood',
};

export const KNOWLEDGE_LABELS: Record<Knowledge, string> = {
  0: 'Unknown',
  1: 'Rumoured',
  2: 'Known',
  3: 'Watched now',
};

export const SETTLEMENT_LABELS: Record<ProjectedSettlement['kind'], string> = {
  order_hall: 'Order hall',
  city: 'City',
  town: 'Town',
  fortress: 'Fortress',
  market: 'Market town',
  village: 'Village',
  ruin: 'Ruins',
};

export const EDGE_LABELS: Record<EdgeKind, string> = {
  land: 'Road',
  river: 'River',
  pass: 'Pass',
  sea: 'Sea lane',
};

export const OMEN_LABELS: Record<Omen['kind'], string> = {
  rise: 'A great rise',
  death_of_a_great: 'A great one fell',
  battle: 'Battle',
  wonder: 'A wonder',
  disaster: 'Disaster',
  festival: 'Festival',
};

/** One label per want the simulation holds (`WantKind` in src/sim/wants.ts). */
export const WANT_LABELS: Record<string, string> = {
  rank: 'Reach the next rank',
  treasure: 'Find a rare treasure',
  standing: 'Lead the house, or at least be heard',
  revenge: 'Settle an old score',
  heirs: 'Have gifted children',
  wealth: 'Gather wealth',
  bond: 'Stand by the head of the house',
  safety: 'Be safe from what they fear',
};

export function escapeHtml(text: string): string {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function bandWord(b: Band): string {
  return BAND_WORDS[b] ?? 'middling';
}

export function wantLabel(kind: string): string {
  if (WANT_LABELS[kind]) return WANT_LABELS[kind];
  return kind.replace(/[._-]+/g, ' ').replace(/^\w/, (ch) => ch.toUpperCase());
}

export interface FormattedRank {
  text: string;
  short: string;
  badgeClass: 'rank-own' | 'rank-seen' | 'rank-heard' | 'rank-beyond' | 'rank-unknown';
  sourceLine: string;
}

/** A `RankAsKnown` in words: exact for our own; seen, heard, far beyond or unknown for others. */
export function formatRank(r: RankAsKnown): FormattedRank {
  const yr = r.year !== null ? `, year ${r.year}` : '';
  if (r.farBeyond) {
    const src = r.source === 'seen' ? 'seen' : r.source === 'heard' ? 'heard' : 'guessed';
    return { text: 'Far beyond us', short: 'Far beyond', badgeClass: 'rank-beyond', sourceLine: `${src}, ${r.certainty}% sure${yr}` };
  }
  if (r.rank === null || r.source === 'unknown') {
    return { text: 'Unknown', short: '?', badgeClass: 'rank-unknown', sourceLine: 'no sighting or word' };
  }
  const name = rankName(r.rank);
  if (r.source === 'own') {
    const level = r.rank > 0 && r.level !== null ? ` ${r.level}` : '';
    return { text: `${name}${level}`, short: `${name}${level}`, badgeClass: 'rank-own', sourceLine: 'one of ours' };
  }
  if (r.source === 'seen') {
    return { text: `Seems ${name}`, short: `~${name}`, badgeClass: 'rank-seen', sourceLine: `seen, ${r.certainty}% sure${yr}` };
  }
  return { text: `Said to be ${name}`, short: `?${name}`, badgeClass: 'rank-heard', sourceLine: `heard, ${r.certainty}% sure${yr}` };
}

export interface FeelingChip {
  label: string;
  tone: 'good' | 'mixed' | 'bad' | 'neutral';
}

/** A person's six feelings for someone, in plain words (at most four). */
export function describeFeelings(f: Feelings): FeelingChip[] {
  const chips: FeelingChip[] = [];
  if (f.affection >= 45) chips.push({ label: 'Deeply fond', tone: 'good' });
  else if (f.affection >= 20) chips.push({ label: 'Warm', tone: 'good' });
  else if (f.affection <= -45) chips.push({ label: 'Contempt', tone: 'bad' });
  else if (f.affection <= -20) chips.push({ label: 'Dislikes', tone: 'bad' });

  if (f.trust >= 45) chips.push({ label: 'Trusts deeply', tone: 'good' });
  else if (f.trust >= 20) chips.push({ label: 'Trusts', tone: 'good' });
  else if (f.trust <= -35) chips.push({ label: 'Deeply wary', tone: 'bad' });
  else if (f.trust <= -15) chips.push({ label: 'Distrusts', tone: 'mixed' });

  if (f.respect >= 50) chips.push({ label: 'Reveres', tone: 'mixed' });
  else if (f.respect >= 25) chips.push({ label: 'Respects', tone: 'mixed' });
  else if (f.respect <= -30) chips.push({ label: 'Scorns', tone: 'bad' });

  if (f.fear >= 50) chips.push({ label: 'Dreads', tone: 'bad' });
  else if (f.fear >= 25) chips.push({ label: 'Fears', tone: 'mixed' });

  if (f.resentment >= 55) chips.push({ label: 'Bitter grudge', tone: 'bad' });
  else if (f.resentment >= 25) chips.push({ label: 'Resents', tone: 'bad' });

  if (f.gratitude >= 40) chips.push({ label: 'Indebted', tone: 'good' });
  else if (f.gratitude >= 20) chips.push({ label: 'Grateful', tone: 'good' });

  if (chips.length === 0) chips.push({ label: 'Neutral', tone: 'neutral' });
  return chips.slice(0, 4);
}

export function formatStanding(standing: number | null): { text: string; tone: FeelingChip['tone'] } {
  if (standing === null) return { text: 'Unknown', tone: 'neutral' };
  const n = `${standing >= 0 ? '+' : ''}${standing}`;
  if (standing >= 50) return { text: `Cordial (${n})`, tone: 'good' };
  if (standing >= 15) return { text: `Friendly (${n})`, tone: 'good' };
  if (standing <= -50) return { text: `Hostile (${n})`, tone: 'bad' };
  if (standing <= -15) return { text: `Strained (${n})`, tone: 'bad' };
  return { text: `Cool (${n})`, tone: 'neutral' };
}

export function formatProvision(provision: number): { label: string; pct: number; tone: FeelingChip['tone'] } {
  const pct = Math.max(4, Math.min(100, Math.round((provision + 100) / 2)));
  if (provision >= 45) return { label: 'Plenty', pct, tone: 'good' };
  if (provision >= 10) return { label: 'Enough', pct, tone: 'good' };
  if (provision >= -20) return { label: 'Tight', pct, tone: 'mixed' };
  return { label: 'Hungry', pct, tone: 'bad' };
}

export interface FormattedHeard {
  category: string;
  source: string;
  isOmen: boolean;
  isHearsay: boolean;
}

/** What kind of news an item is, and how it reached us. */
export function formatHeardMeta(h: HeardItem): FormattedHeard {
  const isHearsay = h.hops > 0;
  const isOmen = h.farBeyond || h.kind.startsWith('death.') || h.kind.includes('battle') || h.kind.includes('war') || (/^rise(\.|$)/.test(h.kind) && (h.rank ?? 0) >= 4);
  const source = h.hops === 0 ? 'seen by our own' : h.hops === 1 ? 'heard first-hand' : `rumour (${h.hops} hops)`;
  const k = h.kind;
  const category =
    k === 'rise' || k.startsWith('rise.')
      ? 'Rank'
      : k.startsWith('duel')
        ? 'Duel'
        : k.startsWith('battle') || k.startsWith('raid') || k.startsWith('war')
          ? 'Conflict'
          : k.startsWith('death')
            ? 'Death'
            : k.includes('seclud')
              ? 'Seclusion'
              : k.includes('journey') || k.includes('treasure')
                ? 'Travel'
                : k.includes('marriage') || k.includes('ally') || k.includes('truce')
                  ? 'Diplomacy'
                  : k.includes('faction') || k.includes('founded') || k.includes('ended')
                    ? 'Houses'
                    : 'Report';
  return { category, source, isOmen, isHearsay };
}

/** One or two letters for a house's badge. */
export function houseInitials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return '?';
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[1][0]).toUpperCase();
}

export function formatPopulation(pop: number): string {
  if (pop >= 10000) return `${(pop / 1000).toFixed(1)}k`;
  return pop.toLocaleString('en-US');
}
