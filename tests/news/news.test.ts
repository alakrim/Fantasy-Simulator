// Tests for N1–N5: witnesses, telling & rumours, hidden perception & impressions,
// council belief hooks, marks, determinism, and zero writes outside `w.news`
// (docs/08-news-brief.md, AGENTS.md).

import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorld } from '../../src/sim/world.ts';
import { runYears } from '../../src/sim/step.ts';
import { DEFAULT_SIM_TUNING, type Tuning } from '../../src/sim/tuning.ts';
import { newPerson, alive } from '../../src/sim/people.ts';
import {
  factionHeardSecluded,
  factionKnowsExpert,
  factionNews,
  glimpseChance,
  hidesStrength,
  impressionOf,
  knownMarks,
  marksOf,
  newsDigest,
  newsYear,
  perceptionLearningBonus,
  perceptionOf,
  veiledRank,
} from '../../src/sim/news/index.ts';
import type { NewsState } from '../../src/sim/news/types.ts';

test('news: deterministic across identical runs and never mutates state outside w.news', () => {
  const a = createWorld('Crimson Winter');
  const b = createWorld('Crimson Winter');
  runYears(a, 60);
  runYears(b, 60);

  assert.deepEqual(a.hashes, b.hashes, 'yearly hashes must match exactly');
  assert.equal(newsDigest(a), newsDigest(b));
  assert.notEqual(newsDigest(a), '', 'newsDigest must reflect w.news state');
  assert.deepEqual((a.news as NewsState).stats, (b.news as NewsState).stats);

  // Calling newsYear directly must not mutate w.people, w.factions, w.counties, w.chronicle or w.stats.
  const before = JSON.stringify({
    people: a.people.length,
    factions: a.factions.map((f) => [f.id, f.wealth, f.leader, f.heard?.length ?? 0]),
    counties: a.counties.map((c) => [c.owner, c.unrest]),
    chronicle: a.chronicle.length,
    stats: a.stats,
  });
  newsYear(a, DEFAULT_SIM_TUNING);
  const after = JSON.stringify({
    people: a.people.length,
    factions: a.factions.map((f) => [f.id, f.wealth, f.leader, f.heard?.length ?? 0]),
    counties: a.counties.map((c) => [c.owner, c.unrest]),
    chronicle: a.chronicle.length,
    stats: a.stats,
  });
  assert.equal(after, before);
});

test('N1 & N2: witnesses see local/omen events, rumours spread with falling certainty and distortion, and old news is pruned', () => {
  const w = createWorld('News Test');
  runYears(w, 80);
  const st = w.news as NewsState;

  assert.ok(st.stats.eventsProcessed > 0);
  assert.ok(st.stats.eventsSeen > 0);
  assert.ok(st.stats.directReports > 0);
  assert.ok(st.stats.rumoursSpread > 0, 'rumours should spread to allies and neighbours');
  assert.ok(st.stats.rumoursDistorted > 0, 'some spread rumours should distort a detail');

  const keepAfter = w.year - DEFAULT_SIM_TUNING['news.rumour.years'];
  const maxItems = DEFAULT_SIM_TUNING['news.rumour.maxPerFaction'];
  for (const [fidStr, items] of Object.entries(st.byFaction)) {
    const f = w.factions[Number(fidStr)];
    assert.ok(f.ended < 0, 'ended factions must be pruned from w.news.byFaction');
    assert.ok(items.length <= maxItems, 'per-faction news must stay bounded');
    for (const it of items) {
      assert.ok(it.heardYear >= keepAfter, `expired news item year ${it.heardYear} should be pruned (now ${w.year})`);
      assert.ok(it.hops <= DEFAULT_SIM_TUNING['news.rumour.maxHops']);
      if (it.hops > 0) {
        assert.ok(it.certainty < DEFAULT_SIM_TUNING['news.rumour.certaintyStart'], 'rumour certainty drops with hops');
        assert.equal((it.text.match(/Word from /g) ?? []).length, 1, 'multi-hop rumours must not double-nest prefixes');
      }
    }
  }

  // Player faction gets the exact same news rules as an NPC faction on the same world state.
  const pWorld = createWorld('News Test');
  runYears(pWorld, 20);
  const npcWorld = createWorld('News Test');
  runYears(npcWorld, 20);
  pWorld.news = undefined;
  npcWorld.news = undefined;
  pWorld.factions[0].isPlayer = true;
  newsYear(pWorld, DEFAULT_SIM_TUNING);
  newsYear(npcWorld, DEFAULT_SIM_TUNING);
  assert.equal(newsDigest(pWorld), newsDigest(npcWorld));
  assert.deepEqual(factionNews(pWorld, 0), factionNews(npcWorld, 0));
});

test('N3: weak observers cannot see a strong cultivator rank, hidden strength veils rank, and gifted perceivers catch glimpses', () => {
  const w = createWorld('Perception Test');
  const T: Tuning = { ...DEFAULT_SIM_TUNING };

  // Construct an openly powerful expert (high pride -> does not hide) and a veiled expert (high prudence & guile, low pride).
  const weak = newPerson(w, T, {
    surname: 'Lin',
    female: false,
    born: -25,
    faction: 0,
    county: 0,
    rank: 2, // Qi Condensation
    level: 3,
  });
  const openExpert = newPerson(w, T, {
    surname: 'Zhao',
    female: false,
    born: -120,
    faction: 1,
    county: 5,
    rank: 4, // Spirit Refinement (2 above Qi Condensation -> far beyond)
    level: 2,
    personality: { ambition: 60, pride: 90, prudence: 40, ruthlessness: 50, loyalty: 50, greed: 40, guile: 20, zeal: 50 },
  });
  const hiddenExpert = newPerson(w, T, {
    surname: 'Su',
    female: true,
    born: -100,
    faction: 1,
    county: 5,
    rank: 4, // Spirit Refinement, veiled down by 1 -> Foundation (readable by Qi Condensation!)
    level: 2,
    personality: { ambition: 50, pride: 15, prudence: 85, ruthlessness: 40, loyalty: 60, greed: 30, guile: 85, zeal: 40 },
  });

  const cautiousQi = newPerson(w, T, {
    surname: 'He',
    female: false,
    born: -35,
    faction: 1,
    county: 5,
    rank: 2, // Qi Condensation -> hides down to Body Constitution (1)
    level: 4,
    personality: { ambition: 45, pride: 20, prudence: 80, ruthlessness: 40, loyalty: 60, greed: 30, guile: 70, zeal: 40 },
  });

  assert.equal(hidesStrength(T, openExpert), false);
  assert.equal(hidesStrength(T, hiddenExpert), true);
  assert.equal(veiledRank(T, hiddenExpert), 3);
  assert.equal(hidesStrength(T, cautiousQi), true);
  assert.equal(veiledRank(T, cautiousQi), 1);

  // Weak observer cannot read open Spirit Refinement expert (gap 2 > rankGap 1).
  const openImp = impressionOf(w, T, weak, openExpert, 'test-open');
  assert.equal(openImp.knownName, false, 'stranger name is not known');
  assert.equal(openImp.farBeyond, true);
  assert.equal(openImp.apparentRank, -1);

  // Ordinary perception observer sees veiled Foundation rank and never catches a glimpse.
  const allOrdinary: Tuning = {
    ...T,
    'news.perception.dist.0': 0,
    'news.perception.dist.1': 100,
    'news.perception.dist.2': 0,
    'news.perception.dist.3': 0,
    'news.perception.dist.4': 0,
  };
  assert.equal(perceptionOf(w, allOrdinary, weak), 1);
  assert.equal(glimpseChance(w, allOrdinary, weak, hiddenExpert), 0);
  const ordImp = impressionOf(w, allOrdinary, weak, hiddenExpert, 'test-ord');
  assert.equal(ordImp.apparentRank, 3);
  assert.equal(ordImp.farBeyond, false);
  assert.equal(ordImp.glimpsedHidden, false);

  // Rare perception observer (tier 4) gets learning bonuses and catches glimpses of hidden strength!
  const allRare: Tuning = {
    ...T,
    'news.perception.dist.0': 0,
    'news.perception.dist.1': 0,
    'news.perception.dist.2': 0,
    'news.perception.dist.3': 0,
    'news.perception.dist.4': 100,
    'news.perception.glimpseBase': 100,
  };
  assert.equal(perceptionOf(w, allRare, weak), 4);
  const bonus = perceptionLearningBonus(w, allRare, weak);
  assert.equal(bonus.tier, 4);
  assert.equal(bonus.artSpeedPct, 3 * T['news.perception.learnArt.perTier']);
  assert.equal(bonus.methodSpeedPct, 3 * T['news.perception.learnMethod.perTier']);

  const rareImp = impressionOf(w, allRare, weak, hiddenExpert, 'test-rare');
  assert.equal(rareImp.glimpsedHidden, true);
  assert.match(rareImp.summary, /something deeper/);

  // Dull perception (tier 0) applies the tunable dull learning penalty.
  const allDull: Tuning = {
    ...T,
    'news.perception.dist.0': 100,
    'news.perception.dist.1': 0,
    'news.perception.dist.2': 0,
    'news.perception.dist.3': 0,
    'news.perception.dist.4': 0,
  };
  const dullBonus = perceptionLearningBonus(w, allDull, weak);
  assert.equal(dullBonus.tier, 0);
  assert.equal(dullBonus.artSpeedPct, -T['news.perception.learnPenalty.dull']);
});

test('N4: council belief helpers know own household directly and learn of outsiders only through evidence', () => {
  const w = createWorld('Beliefs Test');
  const T = DEFAULT_SIM_TUNING;
  const f0 = w.factions[0];
  const f1 = w.factions[1];

  // Own expert is always known directly.
  const own = factionKnowsExpert(w, T, f0.id, f0.id);
  assert.equal(own.known, true);
  assert.equal(own.source, 'own');

  // Put a member of f1 into seclusion in a county where f0 has nobody and no news yet.
  const target = w.living.find((p) => alive(p) && p.faction === f1.id)!;
  target.secluded = { why: 'art', since: w.year, until: w.year + 5 };
  assert.equal(factionHeardSecluded(w, T, f1.id, target.id).believed, true);
  assert.equal(factionHeardSecluded(w, T, f1.id, target.id).source, 'own');

  // Before any sighting or rumour reaches f0, f0 does not know target is secluded.
  const f0HasInCounty = w.living.some((p) => alive(p) && p.faction === f0.id && p.county === target.county);
  if (!f0HasInCounty) {
    assert.equal(factionHeardSecluded(w, T, f0.id, target.id).believed, false);
  }
});

test('N5: marks emerge from temperament, memories and history, and stay hidden from strangers', () => {
  const w = createWorld('Marks Test');
  const T = DEFAULT_SIM_TUNING;

  const subject = newPerson(w, T, {
    surname: 'Chen',
    female: false,
    born: -45,
    faction: 0,
    county: 0,
    rank: 3,
    level: 2,
    personality: { ambition: 55, pride: 60, prudence: 70, ruthlessness: 85, loyalty: 40, greed: 35, guile: 50, zeal: 40 },
  });
  subject.memories.push({ year: -2, kind: 'killed_kin', person: 999, faction: 1, weight: -70 });
  subject.daoInjuries = 1;
  subject.taught = { seclusion: 4 };

  const marks = marksOf(w, T, subject);
  const ids = marks.map((m) => m.id);
  assert.ok(ids.includes('vengeful'), `expected vengeful in ${ids.join(', ')}`);
  assert.ok(ids.includes('reclusive') || ids.includes('scarred'));

  const sameFaction = newPerson(w, T, { surname: 'Chen', female: true, born: -30, faction: 0, county: 0, rank: 2 });
  const stranger = newPerson(w, T, { surname: 'Wu', female: false, born: -30, faction: 2, county: 10, rank: 2 });

  assert.deepEqual(knownMarks(w, T, sameFaction, subject), marks);
  assert.deepEqual(knownMarks(w, T, stranger, subject), [], 'strangers must not know someone else marks');

  // A victorious leader with renown >= news.mark.renown earns the Renowned mark.
  const f0 = w.factions[0];
  f0.leader = subject.id;
  f0.tenure = { leader: subject.id, since: w.year - 5, aggressive: 0, decisions: 5, before: null, renown: T['news.mark.renown'] + 5 };
  const leaderMarks = marksOf(w, T, subject).map((m) => m.id);
  assert.ok(leaderMarks.includes('renowned'), `expected renowned in ${leaderMarks.join(', ')}`);
});
