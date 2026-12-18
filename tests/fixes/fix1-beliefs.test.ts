import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createWorld } from '../../src/sim/world.ts';
import { runYears } from '../../src/sim/step.ts';
import { DEFAULT_SIM_TUNING, t, type Tuning } from '../../src/sim/tuning.ts';
import { believed, learnFromBattle, observeOthers } from '../../src/sim/intel.ts';
import { battlefield, believedCountyValue } from '../../src/sim/factions.ts';
import { matchScore, remember } from '../../src/sim/life.ts';
import { wantsYear } from '../../src/sim/wants.ts';
import { setOut } from '../../src/sim/journeys.ts';
import { knowsOfTreasure } from '../../src/sim/treasures.ts';
import { knowledgeOf } from '../../src/sim/projection.ts';
import { newPerson } from '../../src/sim/people.ts';
import { record, setActiveTuning } from '../../src/sim/chronicle.ts';
import { forgetHolder, getBelief, recordBelief } from '../../src/sim/knowing/index.ts';
import { TRAITS } from '../../src/sim/types.ts';

describe('Fix 1: eliminate NPC omniscience via unified subjective beliefs', () => {
  it('Row 1 (believed): returns unknown with zero truth fallback when a faction has no evidence', () => {
    const T = DEFAULT_SIM_TUNING;
    const w = createWorld('fix1-row1', 1, T);
    const [f, g] = w.factions.filter((x) => x.ended < 0);
    delete f.intel;
    forgetHolder(w, 'faction', f.id);

    const before = believed(w, T, f, g.id);
    assert.equal(before.known, false);
    assert.equal(before.power, 0);
    assert.equal(before.wealth, 0);
    assert.equal(before.year, -1);
    assert.equal(before.confidence, 0);
    assert.equal(before.source, 'none');

    // Mutate g's true treasury and add an unseen powerhouse: believed() must still know nothing.
    g.wealth = 999999;
    newPerson(w, T, {
      surname: 'Hidden',
      born: w.year - 60,
      faction: g.id,
      county: g.seat >= 0 ? g.seat : 0,
      gift: 2,
      rank: 6,
      level: 1,
    });
    const stillUnknown = believed(w, T, f, g.id);
    assert.deepEqual(stillUnknown, before, 'mutating hidden truth must not leak into believed()');

    // Recording evidence in w.knowing makes g known to f.
    recordBelief(w, 'faction', f.id, {
      subjectKind: 'faction',
      subjectId: g.id,
      aspect: 'power',
      value: 320,
      source: 'testimony',
      confidence: 70,
    });
    recordBelief(w, 'faction', f.id, {
      subjectKind: 'faction',
      subjectId: g.id,
      aspect: 'wealth',
      value: 450,
      source: 'testimony',
      confidence: 65,
    });
    const after = believed(w, T, f, g.id);
    assert.equal(after.known, true);
    assert.equal(after.power, 320);
    assert.equal(after.wealth, 450);
    assert.equal(after.source, 'testimony');
    assert.equal(after.confidence, 70);
  });

  it('Row 2 (observeOthers): forms estimates only from visible sightings/counties, never reading g.wealth or unseen people, and logs contradictions', () => {
    const T = DEFAULT_SIM_TUNING;
    const w = createWorld('fix1-row2', 1, T);
    const active = w.factions.filter((x) => x.ended < 0 && x.seat >= 0);

    // Find a visible pair (f sees at least one county of g) and an unseen pair if available.
    let visF = active[0];
    let visG = active[1];
    outer: for (const f of active) {
      const k = knowledgeOf(w, f.id, T);
      for (const g of active) {
        if (g.id === f.id) continue;
        if (w.counties.some((c) => c.owner === g.id && k[c.id] >= 2)) {
          visF = f;
          visG = g;
          break outer;
        }
      }
    }

    observeOthers(w, T);
    const est1 = believed(w, T, visF, visG.id);
    assert.equal(est1.known, true, 'neighbouring faction is observed');

    // Mutate true treasury wealth dramatically: observeOthers must NOT read visG.wealth.
    visG.wealth = 888888;
    delete visF.intel?.[visG.id];
    forgetHolder(w, 'faction', visF.id);
    observeOthers(w, T);
    const est2 = believed(w, T, visF, visG.id);
    assert.equal(est2.wealth, est1.wealth, 'mutating true treasury wealth must not change observed wealth estimate');

    // A battle showing a very different strength supersedes the estimate and preserves the prior claim as a contradiction.
    const battlePower = est2.power + 5000;
    learnFromBattle(w, visF, visG, 200, battlePower, 2, 4, T);
    const pb = getBelief(w, 'faction', visF.id, 'faction', visG.id, 'power');
    assert.ok(pb, 'power belief stored in w.knowing');
    assert.equal(pb!.value, battlePower);
    assert.equal(pb!.source, 'battle');
    assert.ok((pb!.contradictions?.length ?? 0) >= 1, 'prior conflicting estimate preserved in contradictions');
  });

  it('Row 3 (factions): unseen counties never leak true fertility/minerals, and landless enemies cannot be located without sightings or reports', () => {
    const T = DEFAULT_SIM_TUNING;
    const w = createWorld('fix1-row3', 1, T);
    const f = w.factions.find((x) => x.ended < 0 && x.seat >= 0)!;
    const k = knowledgeOf(w, f.id, T);
    const unseenCounty = w.counties.find((c) => k[c.id] === 0);
    assert.ok(unseenCounty, 'world has at least one county unseen by f');

    forgetHolder(w, 'faction', f.id);
    const unknownVal = believedCountyValue(w, T, f, unseenCounty!.id, k);
    assert.equal(unknownVal, t(T, 'intel.unknownCountyValue'));

    // Mutate unseen county to absurdly rich fertility and minerals: believed value must not change.
    w.geo.counties[unseenCounty!.id].fertility = 999;
    w.geo.counties[unseenCounty!.id].minerals = 999;
    assert.equal(
      believedCountyValue(w, T, f, unseenCounty!.id, k),
      unknownVal,
      'mutating fertility/minerals of an unseen county must not leak into believedCountyValue',
    );

    // Once surveyed / told in w.knowing, believedCountyValue uses the recorded belief.
    recordBelief(w, 'faction', f.id, {
      subjectKind: 'county',
      subjectId: unseenCounty!.id,
      aspect: 'county_value',
      value: 275,
      source: 'testimony',
      confidence: 75,
    });
    assert.equal(believedCountyValue(w, T, f, unseenCounty!.id, k), 275);

    // Landless enemy sitting in an unseen county cannot be located by battlefield() until sighted or reported.
    const merc = w.factions.find((x) => x.ended < 0 && x.seat < 0 && x.id !== f.id)!;
    for (const p of w.living) if (p.faction === merc.id) p.county = unseenCounty!.id;
    assert.equal(battlefield(w, T, f, merc, k), -1, 'unlocated landless enemy returns -1');

    recordBelief(w, 'faction', f.id, {
      subjectKind: 'faction',
      subjectId: merc.id,
      aspect: 'location',
      value: unseenCounty!.id,
      source: 'rumour',
      confidence: 55,
    });
    assert.equal(battlefield(w, T, f, merc, k), unseenCounty!.id, 'reported landless enemy is targeted at believed county');
  });

  it('Row 4 (marriages): matchScore ignores true power and true provision of unobserved factions and responds to beliefs', () => {
    const T = DEFAULT_SIM_TUNING;
    const w = createWorld('fix1-row4', 1, T);
    const [f, g] = w.factions.filter((x) => x.ended < 0 && x.seat >= 0);
    delete f.intel;
    forgetHolder(w, 'faction', f.id);

    const own = newPerson(w, T, {
      surname: 'Own',
      female: false,
      born: w.year - 24,
      faction: f.id,
      county: f.seat,
      gift: 2,
      rank: 2,
      level: 3,
    });
    const other = newPerson(w, T, {
      surname: 'Other',
      female: true,
      born: w.year - 22,
      faction: g.id,
      county: g.seat,
      gift: 2,
      rank: 2,
      level: 3,
    });
    const judge = f.leader >= 0 ? w.people[f.leader] : own;
    judge.personality.pride = 90;

    g.provision = -90;
    const scoreBefore = matchScore(w, T, own, other, judge, 77, 400);

    // Flip g's true provision to +100 and flood g with rank-6 experts: f has no evidence, so matchScore must not change!
    g.provision = 100;
    for (let i = 0; i < 3; i++) {
      newPerson(w, T, {
        surname: 'SecretElder',
        born: w.year - 80,
        faction: g.id,
        county: g.seat,
        gift: 2,
        rank: 6,
        level: 1,
      });
    }
    const scoreUnobserved = matchScore(w, T, own, other, judge, 77, 400);
    assert.equal(scoreUnobserved, scoreBefore, 'mutating unobserved faction provision and power must not alter matchScore');

    // Now give f evidence that g is strong and prosperous.
    recordBelief(w, 'faction', f.id, {
      subjectKind: 'faction',
      subjectId: g.id,
      aspect: 'power',
      value: 1200,
      source: 'direct',
      confidence: 85,
    });
    recordBelief(w, 'faction', f.id, {
      subjectKind: 'faction',
      subjectId: g.id,
      aspect: 'wealth',
      value: 900,
      source: 'direct',
      confidence: 85,
    });
    const scoreObserved = matchScore(w, T, own, other, judge, 77, 400);
    assert.ok(scoreObserved > scoreBefore, `believed strength and prosperity raises matchScore (${scoreObserved} > ${scoreBefore})`);
  });

  it('Row 5 (wants/fearsOf): hidden inherited grudges and private plot enmity are not feared until learned in w.knowing', () => {
    const T = DEFAULT_SIM_TUNING;
    const w = createWorld('fix1-row5', 1, T);
    const [f1, f2] = w.factions.filter((x) => x.ended < 0 && x.seat >= 0);

    const target = newPerson(w, T, {
      surname: 'Target',
      born: w.year - 35,
      faction: f1.id,
      county: f1.seat,
      gift: 2,
      rank: 2,
      level: 5,
    });
    for (const k of TRAITS) target.personality[k] = 50;
    target.personality.prudence = 90;

    // A dead parent held a grudge against target; child silently inherited it while living away.
    const deadParent = newPerson(w, T, {
      surname: 'DeadParent',
      born: w.year - 70,
      faction: f2.id,
      county: f2.seat,
      gift: 2,
      rank: 3,
      level: 5,
    });
    deadParent.died = w.year; // >= 0 means dead (`alive(p)` is `p.died < 0`)
    remember(T, deadParent, { year: w.year - 10, kind: 'humiliated', person: target.id, faction: f1.id, weight: -90 });

    const secretAvenger = newPerson(w, T, {
      surname: 'Avenger',
      born: w.year - 30,
      faction: f2.id,
      county: f1.seat, // even right in target's own county, target must not fear a hidden inherited grudge!
      father: deadParent.id,
      gift: 2,
      rank: 4,
      level: 3,
    });
    secretAvenger.personality.guile = 0;
    secretAvenger.personality.pride = 100; // openly rank 4 when seen
    remember(T, secretAvenger, { year: w.year - 10, kind: 'humiliated', person: target.id, faction: f1.id, weight: -45 });

    // A private loyalist holds a secret `conspired` grudge against target.
    const loyalist = newPerson(w, T, {
      surname: 'Loyalist',
      born: w.year - 30,
      faction: f1.id,
      county: f1.seat,
      gift: 2,
      rank: 4,
      level: 2,
    });
    remember(T, loyalist, { year: w.year, kind: 'conspired', person: target.id, faction: f1.id, weight: -80 });

    wantsYear(w, T, [target]);
    assert.ok(
      !target.fears?.some((fear) => fear.kind === 'enemy' && (fear.target === secretAvenger.id || fear.target === loyalist.id)),
      `target must not omnisciently fear hidden inherited or secret plot grudges (${JSON.stringify(target.fears)})`,
    );

    // Once target learns via testimony in w.knowing that secretAvenger holds a grudge, target fears them.
    recordBelief(w, 'person', target.id, {
      subjectKind: 'person',
      subjectId: secretAvenger.id,
      aspect: 'grudge',
      value: 80,
      source: 'testimony',
      confidence: 90,
    });
    wantsYear(w, T, [target]);
    assert.ok(
      target.fears?.some((fear) => fear.kind === 'enemy' && fear.target === secretAvenger.id),
      `target fears secretAvenger once warned in w.knowing (${JSON.stringify(target.fears)})`,
    );
  });

  it('Row 6 (treasures/journeys): undiscovered treasures are not sought until witnessed or recorded in w.knowing', () => {
    const T_go: Tuning = { ...DEFAULT_SIM_TUNING, 'journey.goPercent': 200, 'news.witness.localChance': 100 }; // normal treasure.sight > 0!
    const w = createWorld('fix1-row6', 1, T_go);
    setActiveTuning(w, T_go);
    w.treasures = [];

    const f = w.factions.find((x) => x.ended < 0 && x.seat >= 0)!;
    const seeker = newPerson(w, T_go, {
      surname: 'Seeker',
      born: w.year - 50,
      faction: f.id,
      county: f.seat,
      gift: 2,
      rank: 4,
      level: 1,
    });
    seeker.method = 'thunder';
    seeker.progress = 1000;
    seeker.wants = [{ kind: 'treasure', weight: 100, target: -1 }];

    // Lay an undiscovered thunder treasure in an adjacent county (previously visible via knowledgeOf!).
    const adjCounty = w.adjacency[f.seat][0];
    const tr = { id: 0, element: 'thunder' as const, county: adjCounty, appeared: w.year, holder: -1, keeper: -1, used: false };
    w.treasures.push(tr);

    assert.equal(knowsOfTreasure(w, seeker, tr), false, 'undiscovered treasure in adjacent county is unknown');
    setOut(w, T_go, [seeker]);
    assert.equal(seeker.journey, undefined, 'expert does not set out for an undiscovered treasure');

    // Witnessing a treasure.omen in adjCounty records a belief for witnesses present there.
    const scout = newPerson(w, T_go, {
      surname: 'Scout',
      born: w.year - 25,
      faction: f.id,
      county: adjCounty,
      gift: 2,
      rank: 2,
      level: 1,
    });
    // Ensure scout isn't crowded out of maxPerEvent witnesses if adjCounty has many residents.
    const T_cap: Tuning = { ...T_go, 'news.witness.maxPerEvent': 200 };
    setActiveTuning(w, T_cap);
    record(w, 'treasure.omen', { county: adjCounty, x: 'thunder', notability: 1 });
    assert.equal(knowsOfTreasure(w, scout, tr), true, 'local witness of treasure.omen knows of the treasure');

    // Once seeker's faction receives word in w.knowing, seeker sets out!
    recordBelief(w, 'faction', f.id, {
      subjectKind: 'treasure',
      subjectId: tr.id,
      aspect: 'known',
      value: 1,
      source: 'testimony',
      sourceId: scout.id,
      confidence: 85,
    });
    assert.equal(knowsOfTreasure(w, seeker, tr), true);
    setOut(w, T_go, [seeker]);
    assert.ok(seeker.journey, 'expert sets out once faction knows of the treasure');
    assert.equal(seeker.journey!.target, tr.id);
  });

  it('determinism: two 40-year runs with all three fixes active match hashes bit-for-bit', () => {
    const T = DEFAULT_SIM_TUNING;
    const w1 = createWorld('fix1-det', 1, T);
    const w2 = createWorld('fix1-det', 1, T);
    runYears(w1, 40, T);
    runYears(w2, 40, T);
    assert.deepEqual(w1.hashes, w2.hashes);
  });
});
