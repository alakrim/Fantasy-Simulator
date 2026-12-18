// Fix 2 tests: historical causality, real-time witnessing, and subjective reports
// (docs/13-fixes-brief.md §2, docs/news-notes.md §12-13).

import test from 'node:test';
import assert from 'node:assert/strict';

import { createWorld } from '../../src/sim/world.ts';
import { record, setActiveTuning } from '../../src/sim/chronicle.ts';
import { newPerson, setFaction } from '../../src/sim/people.ts';
import { DEFAULT_SIM_TUNING, type Tuning } from '../../src/sim/tuning.ts';
import { travelDays } from '../../src/sim/reach.ts';
import {
  factionHeardSecluded,
  factionNews,
  newsYear,
  witnessesOf,
} from '../../src/sim/news/index.ts';

test('Fix 2 causality: arriving the tick after a rise does not make you a witness; leaving after seeing keeps you one', () => {
  const w = createWorld('Fix2 Causality');
  const T: Tuning = {
    ...DEFAULT_SIM_TUNING,
    'news.witness.localChance': 100,
    'news.witness.regionalChance': 100,
    'news.witness.greatChance': 100,
    'news.witness.neighbourChance': 0,
    'news.witness.omenFarChance': 0,
    'news.tell.baseChance': 100,
  };
  setActiveTuning(w, T);

  const fSubject = w.factions[0];
  const fEarly = w.factions[1];
  const fLate = w.factions[2];

  // Clear other people out of county 0 so maxPerEvent cannot squeeze out our test actors.
  const eventCounty = 0;
  const dist = travelDays(w, eventCounty);
  const farCounty = w.counties
    .map((c) => c.id)
    .filter((id) => id !== eventCounty && !w.adjacency[eventCounty].includes(id))
    .sort((a, b) => dist[b] - dist[a] || a - b)[0];

  for (const p of w.living) {
    if (p.county === eventCounty) p.county = farCounty;
  }

  const breaker = newPerson(w, T, {
    surname: 'Stroud',
    female: false,
    born: -60,
    faction: fSubject.id,
    county: eventCounty,
    rank: 3, // Adept, openly displayed
    level: 1,
    personality: { ambition: 60, pride: 95, prudence: 20, ruthlessness: 50, loyalty: 50, greed: 30, guile: 15, zeal: 50 },
  });

  // Witness A is physically in `eventCounty` when the rise happens.
  const witnessA = newPerson(w, T, {
    surname: 'Crane',
    female: false,
    born: -35,
    faction: fEarly.id,
    county: eventCounty,
    rank: 3,
    level: 1,
    personality: { ambition: 50, pride: 50, prudence: 50, ruthlessness: 50, loyalty: 95, greed: 30, guile: 10, zeal: 50 },
  });

  // Bystander B is far away when the rise happens.
  const lateB = newPerson(w, T, {
    surname: 'Weston',
    female: true,
    born: -35,
    faction: fLate.id,
    county: farCounty,
    rank: 3,
    level: 1,
    personality: { ambition: 50, pride: 50, prudence: 50, ruthlessness: 50, loyalty: 95, greed: 30, guile: 10, zeal: 50 },
  });

  // Ensure leaders exist and are alive so reporting can deliver.
  assert.ok(fEarly.leader >= 0 && fLate.leader >= 0);

  // Event happens at tick t.
  const evIndex = w.chronicle.length;
  record(w, 'rise', {
    people: [breaker.id],
    county: eventCounty,
    x: 'Adept',
    notability: 1,
  });

  // On the very next tick (BEFORE newsYear / newsTick runs), Witness A departs and Bystander B arrives!
  w.tick++;
  witnessA.county = farCounty;
  lateB.county = eventCounty;

  // Also mutate breaker's rank later to prove perception was frozen at tick t.
  breaker.rank = 5;

  const rec = witnessesOf(w, evIndex);
  assert.ok(rec, 'real-time witness record must exist immediately upon record()');
  assert.ok(rec!.directWitnesses.includes(witnessA.id), 'Witness A who was present and then left MUST remain a witness');
  assert.ok(!rec!.directWitnesses.includes(lateB.id), 'Bystander B who arrived the tick after MUST NOT become a witness');

  // Now run news reporting.
  newsYear(w, T);

  const earlyItems = factionNews(w, fEarly.id).filter((it) => it.eventIndex === evIndex);
  const lateDirect = factionNews(w, fLate.id).filter((it) => it.eventIndex === evIndex && it.hops === 0);
  assert.equal(earlyItems.length, 1, 'Witness A reports what they saw even after leaving the county');
  assert.equal(earlyItems[0].teller, witnessA.id);
  assert.equal(earlyItems[0].perceivedRank, 3, 'perceived rank frozen at the moment of the event, before breaker changed to rank 5');
  assert.equal(lateDirect.length, 0, 'Bystander B who arrived after the event must never send a direct witness report');
});

test('Fix 2 subjective reports: report carries witness perception (veiled or farBeyond), never objective chronicle text', () => {
  const w = createWorld('Fix2 Subjective');
  const T: Tuning = {
    ...DEFAULT_SIM_TUNING,
    'news.witness.localChance': 100,
    'news.witness.regionalChance': 100,
    'news.witness.greatChance': 100,
    'news.witness.neighbourChance': 0,
    'news.witness.omenFarChance': 0,
    'news.tell.baseChance': 100,
    'news.perception.dist.0': 0,
    'news.perception.dist.1': 100,
    'news.perception.dist.2': 0,
    'news.perception.dist.3': 0,
    'news.perception.dist.4': 0,
  };
  setActiveTuning(w, T);

  const fSubject = w.factions[0];
  const fObserver = w.factions[1];
  const county = 2;
  const elsewhere = 3;
  for (const p of w.living) {
    if (p.county === county) p.county = elsewhere;
  }

  // Weak Trained observer (rank 2): cannot see an open Expert (rank 4 -> farBeyond),
  // and reads a veiled Expert as an Adept (rank 3).
  const observer = newPerson(w, T, {
    surname: 'Lorne',
    female: false,
    born: -25,
    faction: fObserver.id,
    county,
    rank: 2,
    level: 3,
    personality: { ambition: 40, pride: 40, prudence: 50, ruthlessness: 40, loyalty: 95, greed: 30, guile: 10, zeal: 50 },
  });

  const openExpert = newPerson(w, T, {
    surname: 'Thorne',
    female: false,
    born: -110,
    faction: fSubject.id,
    county,
    rank: 4, // Expert, open (high pride -> does not veil)
    level: 1,
    personality: { ambition: 60, pride: 95, prudence: 30, ruthlessness: 50, loyalty: 50, greed: 40, guile: 15, zeal: 50 },
  });

  const veiledExpert = newPerson(w, T, {
    surname: 'Sable',
    female: true,
    born: -100,
    faction: fSubject.id,
    county,
    rank: 4, // Expert, veiled down by 1 -> Adept
    level: 1,
    personality: { ambition: 50, pride: 15, prudence: 90, ruthlessness: 40, loyalty: 60, greed: 30, guile: 90, zeal: 40 },
  });

  const openIdx = w.chronicle.length;
  const openEvent = record(w, 'rise', {
    people: [openExpert.id],
    county,
    x: 'Expert',
    notability: 2,
  });

  const veiledIdx = w.chronicle.length;
  const veiledEvent = record(w, 'rise', {
    people: [veiledExpert.id],
    county,
    x: 'Expert',
    notability: 2,
  });

  newsYear(w, T);

  const openReport = factionNews(w, fObserver.id).find((it) => it.eventIndex === openIdx);
  assert.ok(openReport, 'observer reported the open rise');
  assert.equal(openReport!.teller, observer.id);
  assert.equal(openReport!.farBeyond, true);
  assert.equal(openReport!.perceivedRank, -1);
  assert.ok(!openReport!.text.includes('Expert'), `report must not leak objective chronicle rank: "${openReport!.text}"`);
  assert.ok(!openReport!.text.includes(openEvent.text), 'report must not copy objective chronicle text');
  assert.match(openReport!.text, /far beyond me/i);

  const veiledReport = factionNews(w, fObserver.id).find((it) => it.eventIndex === veiledIdx);
  assert.ok(veiledReport, 'observer reported the veiled rise');
  assert.equal(veiledReport!.farBeyond, false);
  assert.equal(veiledReport!.perceivedRank, 3, 'observer saw a veiled Expert as an Adept');
  assert.ok(!veiledReport!.text.includes('Expert'), `report must not leak veiled true rank: "${veiledReport!.text}"`);
  assert.ok(!veiledReport!.text.includes(veiledEvent.text), 'report must not copy objective chronicle text');
  assert.match(veiledReport!.text, /Adept/);
});

test('Fix 2 + news-notes §12: notable rises (notability 2) are seen as omens from neighbouring counties', () => {
  const w = createWorld('Fix2 Omen');
  const T: Tuning = {
    ...DEFAULT_SIM_TUNING,
    'news.witness.neighbourChance': 100,
    'news.witness.maxPerEvent': 200,
    'news.tell.baseChance': 100,
  };
  setActiveTuning(w, T);

  const county = 0;
  const nb = w.adjacency[county][0];
  const nearSet = new Set([county, ...w.adjacency[county]]);
  const far = w.counties.find((c) => !nearSet.has(c.id))!.id;
  for (const p of w.living) {
    if (nearSet.has(p.county)) p.county = far;
  }

  const fSubject = w.factions[0];
  const fNeighbour = w.factions[1];
  const breaker = newPerson(w, T, { surname: 'Hale', female: false, born: -110, faction: fSubject.id, county, rank: 4, level: 1 });
  const watcher = newPerson(w, T, {
    surname: 'Qiu',
    female: false,
    born: -40,
    faction: fNeighbour.id,
    county: nb,
    rank: 3,
    level: 1,
    personality: { ambition: 50, pride: 50, prudence: 50, ruthlessness: 50, loyalty: 95, greed: 30, guile: 10, zeal: 50 },
  });

  const idx = w.chronicle.length;
  record(w, 'rise', {
    people: [breaker.id],
    county,
    x: 'Expert',
    notability: 2,
  });

  const rec = witnessesOf(w, idx)!;
  assert.ok(rec.omenWitnesses.includes(watcher.id), 'neighbouring watcher must witness the omen of a rise');
  newsYear(w, T);
  const rep = factionNews(w, fNeighbour.id).find((it) => it.eventIndex === idx);
  assert.ok(rep, 'neighbouring faction must receive omen report');
});

test('Fix 2 + news-notes §13: household witnesses can leak an expert seclusion to connected outsiders', () => {
  const w = createWorld('Fix2 Seclusion Leak');
  const T: Tuning = {
    ...DEFAULT_SIM_TUNING,
    'news.witness.localChance': 100,
    'news.tell.seclusionLeak': 100,
  };
  setActiveTuning(w, T);

  const fSubject = w.factions[0];
  const fOutside = w.factions[1];
  const county = fSubject.seat >= 0 ? fSubject.seat : 0;
  // Connect the two factions via marriages (in-laws).
  fSubject.relations[fOutside.id] = { value: 20, war: false, warSince: -1, truceUntil: -1, alliance: false, marriages: 2 };

  const expert = newPerson(w, T, { surname: 'Mo', female: false, born: -120, faction: fSubject.id, county, rank: 4, level: 2 });
  expert.secluded = { why: 'art', since: w.year, until: w.year + 5 };

  // Several loose-lipped household members witness the seclusion.
  for (let i = 0; i < 6; i++) {
    const m = newPerson(w, T, {
      surname: 'Mo',
      female: i % 2 === 0,
      born: -30 - i,
      faction: fSubject.id,
      county,
      rank: 2,
      level: 1,
      personality: { ambition: 50, pride: 50, prudence: 30, ruthlessness: 40, loyalty: 15, greed: 60, guile: 85, zeal: 30 },
    });
    setFaction(w, m, fSubject.id);
  }

  record(w, 'secluded', { people: [expert.id], factions: [fSubject.id], county, x: 'to hone their arts', notability: 1 });
  newsYear(w, T);

  const belief = factionHeardSecluded(w, T, fOutside.id, expert.id);
  assert.equal(belief.believed, true, 'connected outside faction should hear of seclusion leaked by loose-lipped household witnesses');
});
