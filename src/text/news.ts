// Telling the news to one house (docs/19): what happened, and how it reached
// them, chosen from the line bank by what the house knows.
//
// Every fact comes from the news item as the house holds it (who they think
// it was, where they think it happened, how sure they are) and from the
// house's own ties. Never from the chronicle's truth: a distorted rumour is
// told as the house believes it, and nothing here knows it is distorted.
//
// Pure: reads the world, changes nothing. The same item always reads the
// same for the same house and the same list.

import type { World } from '../sim/types.ts';
import type { NewsItem } from '../sim/news/types.ts';
import { fullName } from '../sim/people.ts';
import { rankName } from '../sim/rules.ts';
import { t, type Tuning, DEFAULT_SIM_TUNING } from '../sim/tuning.ts';
import { tell, type Facts } from './lines.ts';

/** A house's name as it reads inside a sentence. */
export function houseName(w: World, id: number): string {
  if (id < 0 || id >= w.factions.length) return 'a house no one could name';
  const n = w.factions[id].name;
  return /\bfamily$/i.test(n) ? `the ${n}` : n;
}

/** How the house stands with another, as it would say it. */
export function sideOf(w: World, viewer: number, other: number, T: Tuning = DEFAULT_SIM_TUNING): string {
  if (other < 0 || other >= w.factions.length) return 'none';
  if (other === viewer) return 'us';
  const r = w.factions[viewer]?.relations[other];
  if (!r) return 'other';
  if (r.war) return 'war';
  if (r.alliance) return 'ally';
  if (r.marriages > 0) return 'kin';
  if (r.value <= t(T, 'news.text.feud')) return 'feud';
  return 'other';
}

/** The facts and slots for one item, as `viewer` holds it. `again`: the same kind, place and year was heard before. */
export function newsFacts(w: World, viewer: number, n: NewsItem, again: boolean, T: Tuning = DEFAULT_SIM_TUNING): { facts: Facts; slots: Record<string, string> } {
  const person = n.subjectPerson >= 0 && n.subjectPerson < w.people.length ? w.people[n.subjectPerson] : null;
  const leader = w.factions[viewer]?.leader ?? -1;
  const via = n.hops > 0 ? 'rumour' : n.teller >= 0 && n.teller === leader ? 'self' : 'witness';
  const sure = n.certainty >= t(T, 'news.text.sure') ? 'sure' : n.certainty >= t(T, 'news.text.likely') ? 'likely' : 'thin';
  const ours = !!person && person.faction === viewer;
  const county = n.county >= 0 && n.county < w.counties.length ? w.counties[n.county] : null;
  const facts: Facts = {
    kind: n.kind,
    via,
    sure,
    far: n.hops >= t(T, 'news.text.farHops'),
    // Seen only from a distance: a first-hand report that starts below the certainty of a sighting.
    afar: n.hops === 0 && n.certainty < t(T, 'news.rumour.certaintyStart'),
    // The one who told it is the one it is about.
    byWho: n.teller >= 0 && n.teller === n.subjectPerson,
    named: !!person,
    rank: n.farBeyond ? 'beyond' : n.perceivedRank >= 0 ? 'known' : 'unknown',
    ours,
    side: sideOf(w, viewer, n.subjectFaction, T),
    home: !!county && county.owner === viewer,
    again,
  };
  const who = person ? fullName(person) : n.farBeyond ? 'someone far beyond us' : 'a stranger';
  const slots: Record<string, string> = {
    who,
    rank: n.perceivedRank >= 0 ? rankName(n.perceivedRank) : 'an unknown rank',
    house: houseName(w, n.subjectFaction),
    county: county ? w.geo.counties[county.id].name : 'a place no one could name',
    teller: n.teller >= 0 && n.teller < w.people.length ? fullName(w.people[n.teller]) : 'one of ours',
    source: n.sourceFaction >= 0 ? houseName(w, n.sourceFaction) : 'travellers',
  };
  return { facts, slots };
}

export interface ToldNews {
  id: number;
  text: string;
  what: string | null;
  frame: string | null;
}

/**
 * Tell a list of items to `viewer`. Items are told oldest first, so the lines just used can be
 * avoided, and returned in the order given.
 */
export function tellNews(w: World, viewer: number, items: readonly NewsItem[], T: Tuning = DEFAULT_SIM_TUNING): ToldNews[] {
  const lookback = t(T, 'news.text.lookback');
  const order = items.map((_, i) => i).sort((a, b) => items[a].heardYear - items[b].heardYear || items[a].id - items[b].id);
  const recentWhat = new Map<string, string[]>();
  const recentFrame: string[] = [];
  const seen = new Set<string>();
  const out: ToldNews[] = new Array(items.length);
  for (const i of order) {
    const n = items[i];
    const place = `${n.kind}|${n.county}|${n.year}`;
    const again = seen.has(place);
    seen.add(place);
    const { facts, slots } = newsFacts(w, viewer, n, again, T);
    const keys = [w.seed, viewer, n.id];
    const rw = recentWhat.get(n.kind) ?? [];
    const what = tell('news.what', facts, slots, { keys, recent: rw, capital: false, fallback: n.text });
    if (what.line) recentWhat.set(n.kind, [...rw, what.line].slice(-lookback));
    const frame = tell(
      'news.frame',
      facts,
      { ...slots, what: what.text, What: what.text.length ? what.text[0].toUpperCase() + what.text.slice(1) : what.text },
      { keys: [...keys, 'frame'], recent: recentFrame, fallback: what.text },
    );
    if (frame.line) {
      recentFrame.push(frame.line);
      if (recentFrame.length > lookback) recentFrame.shift();
    }
    out[i] = { id: n.id, text: frame.text, what: what.line, frame: frame.line };
  }
  return out;
}
