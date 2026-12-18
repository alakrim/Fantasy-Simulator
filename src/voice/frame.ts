// V1: The speaker's frame (docs/09-voice-brief.md §3 V1).
//
// `frameFor(w, T, speaker, asker, topic)` returns a plain object containing ONLY what
// `speaker` knows or believes — never the true world laws, never hidden stats, never
// hidden strength the speaker has not seen through, and never events they have not heard.
// Strictly read-only: mutates nothing in `w`, not even under `w.news`.

import type { Faction, Ledger, Person, World } from '../sim/types.ts';
import { clamp, div } from '../sim/util.ts';
import { DEFAULT_SIM_TUNING, t, type Tuning } from '../sim/tuning.ts';
import { alive, fullName, isCloseKin } from '../sim/people.ts';
import { opinion } from '../sim/factions.ts';
import { secluded } from '../sim/seclusion.ts';
import { knowledgeOf } from '../sim/projection.ts';
import {
  factionHeardSecluded,
  factionKnowsExpert,
  factionNews,
  hidesStrength,
  impressionOf,
  knownMarks,
  knowsPerson,
  veiledRank,
} from '../sim/news/index.ts';
import type { NewsState } from '../sim/news/types.ts';
import { VOICE_CONTENT } from './content.ts';
import { feeling } from '../sim/laws.ts';
import { templateOf } from '../sim/knowledge.ts';
import { rankName, topRank } from '../sim/rules.ts';
import type { AskerView, SpeakerFrame, SpeakerSelfView, Topic, VoiceFact } from './types.ts';

const STRANGER_LABEL = 'a stranger';

function surenessToCertainty(sure: string): number {
  if (sure === 'convinced') return 90;
  if (sure === 'fairly sure') return 70;
  if (sure === 'a hunch') return 45;
  return 25;
}

function describeLedger(ledger: Ledger): { answer: number; sure: string; mostly: string; certainty: number } {
  const f = feeling(ledger, DEFAULT_SIM_TUNING);
  return {
    answer: f.answer,
    sure: f.sure,
    mostly: f.mostly,
    certainty: surenessToCertainty(f.sure),
  };
}

function houseName(w: World, factionId: number): string {
  if (factionId < 0 || factionId >= w.factions.length) return 'no house (a wanderer)';
  return w.factions[factionId].name;
}

function rankText(rank: number): string {
  return rankName(clamp(rank, 0, topRank()));
}

/** County knowledge for `speaker`: uses faction knowledge when in a house, or local presence for a wanderer. */
function speakerCountyKnowledge(w: World, T: Tuning, speaker: Person, countyId: number): number {
  if (countyId < 0 || countyId >= w.counties.length) return 0;
  if (speaker.faction >= 0 && speaker.faction < w.factions.length && w.factions[speaker.faction].ended < 0) {
    return knowledgeOf(w, speaker.faction, T)[countyId] ?? 0;
  }
  if (speaker.county === countyId) return 3;
  if ((w.adjacency[speaker.county] ?? []).includes(countyId)) return 2;
  return 0;
}

function buildSelfView(w: World, T: Tuning, speaker: Person, sameHouse: boolean, closeKin: boolean): SpeakerSelfView {
  const hiding = hidesStrength(T, speaker);
  const admittedRank = hiding && !sameHouse && !closeKin ? veiledRank(T, speaker) : speaker.rank;
  const f = speaker.faction >= 0 ? w.factions[speaker.faction] : null;
  const wants = (speaker.wants ?? []).map((aim) => ({
    kind: aim.kind,
    label: VOICE_CONTENT.wants[aim.kind] ?? aim.kind,
    weight: aim.weight,
  }));
  const fears = (speaker.fears ?? []).map((aim) => ({
    kind: aim.kind,
    label: VOICE_CONTENT.fears[aim.kind] ?? aim.kind,
    weight: aim.weight,
  }));
  return {
    id: speaker.id,
    name: fullName(speaker),
    rank: speaker.rank,
    rankName: rankText(speaker.rank),
    admittedRank,
    admittedRankName: rankText(admittedRank),
    hidingStrength: hiding,
    factionId: speaker.faction,
    house: houseName(w, speaker.faction),
    isLeader: Boolean(f && f.ended < 0 && f.leader === speaker.id),
    wants,
    fears,
  };
}

function buildAskerView(w: World, T: Tuning, speaker: Person, asker: Person): AskerView {
  const sameHouse = speaker.faction >= 0 && speaker.faction === asker.faction;
  const closeKin = speaker.spouse === asker.id || isCloseKin(w, speaker, asker);
  const imp = impressionOf(w, T, speaker, asker, w.year);
  const marks = knownMarks(w, T, speaker, asker);
  const op = opinion(w, speaker, asker);
  const maxMem = t(T, 'voice.frame.maxMemories');
  const memories = speaker.memories
    .filter((m) => m.person === asker.id || (asker.faction >= 0 && m.faction === asker.faction))
    .slice()
    .sort((a, b) => b.year - a.year || Math.abs(b.weight) - Math.abs(a.weight))
    .slice(0, maxMem)
    .map((m) => ({ year: m.year, kind: m.kind, weight: m.weight }));

  return {
    id: asker.id,
    name: imp.knownName ? fullName(asker) : STRANGER_LABEL,
    knownName: imp.knownName,
    sameHouse,
    closeKin,
    opinion: op,
    impression: imp,
    marks,
    memories,
  };
}

function selfFacts(w: World, T: Tuning, speaker: Person, self: SpeakerSelfView, asker: AskerView): VoiceFact[] {
  const facts: VoiceFact[] = [];
  const nextRank = rankText(Math.min(6, self.admittedRank + 1));
  const lowerRank = rankText(Math.max(1, self.admittedRank - 1));

  facts.push({
    id: 'self.rank',
    category: 'self.rank',
    summary: `I am of the ${self.admittedRankName} rank, belonging to ${self.house}.`,
    bentSummary: self.hidingStrength
      ? `I am merely at ${lowerRank}, keeping to myself in ${self.house}.`
      : `I stand near the peak of ${self.admittedRankName} — closer to ${nextRank} than most think.`,
    source: 'own',
    certainty: 100,
    sensitive: self.hidingStrength && !asker.sameHouse && !asker.closeKin,
    verifiable: asker.sameHouse || (!self.hidingStrength && asker.impression.apparentRank === self.admittedRank),
    subjectPerson: speaker.id,
    subjectFaction: speaker.faction,
    boastsStrength: true,
  });

  if (self.wants.length > 0) {
    const top = self.wants[0];
    facts.push({
      id: `self.want.${top.kind}`,
      category: 'self.want',
      summary: `What weighs on my mind most is ${top.label}.`,
      bentSummary: `I only seek a quiet year of training.`,
      source: 'own',
      certainty: 100,
      sensitive: top.kind === 'revenge' || top.kind === 'standing',
      verifiable: false,
      subjectPerson: speaker.id,
      subjectFaction: speaker.faction,
      boastsStrength: top.kind === 'rank' || top.kind === 'standing',
    });
  }

  if (self.fears.length > 0) {
    const top = self.fears[0];
    facts.push({
      id: `self.fear.${top.kind}`,
      category: 'self.fear',
      summary: `What worries me most is ${top.label}.`,
      bentSummary: `Nothing troubles me right now.`,
      source: 'own',
      certainty: 100,
      sensitive: true,
      verifiable: false,
      subjectPerson: speaker.id,
      subjectFaction: speaker.faction,
      boastsStrength: false,
    });
  }

  if ((speaker.woundedUntil ?? -1) > w.year) {
    facts.push({
      id: 'self.wounded',
      category: 'self.wound',
      summary: `I am still recovering from a grave wound.`,
      bentSummary: `My strength is completely intact.`,
      source: 'own',
      certainty: 100,
      sensitive: true,
      verifiable: false,
      subjectPerson: speaker.id,
      subjectFaction: speaker.faction,
      boastsStrength: false,
    });
  }

  if (secluded(w, speaker)) {
    facts.push({
      id: 'self.secluded',
      category: 'self.secluded',
      summary: `I have withdrawn into seclusion (${speaker.secluded!.why}).`,
      bentSummary: `I am only resting briefly and remain ready to act.`,
      source: 'own',
      certainty: 100,
      sensitive: true,
      verifiable: asker.sameHouse,
      subjectPerson: speaker.id,
      subjectFaction: speaker.faction,
      boastsStrength: false,
    });
  }

  return facts;
}

function personFacts(w: World, T: Tuning, speaker: Person, asker: Person, askerView: AskerView, targetId: number): VoiceFact[] {
  if (targetId < 0 || targetId >= w.people.length) return [];
  const target = w.people[targetId];
  const facts: VoiceFact[] = [];
  const sameHouse = speaker.faction >= 0 && speaker.faction === target.faction;
  const known = knowsPerson(w, speaker, target);
  const inSameCounty = speaker.county === target.county && alive(target);

  // Only include direct impression if speaker knows them or lives in the same county.
  if (known || inSameCounty) {
    const imp = impressionOf(w, T, speaker, target, w.year);
    const who = imp.knownName ? fullName(target) : STRANGER_LABEL;
    const rankPhrase = imp.farBeyond
      ? 'far beyond my rank'
      : rankText(imp.apparentRank);
    const bentRank = imp.farBeyond
      ? 'strong enough to keep clear of'
      : rankText(clamp(imp.apparentRank + 1, 1, topRank()));

    facts.push({
      id: `person.impression.${target.id}`,
      category: 'person.impression',
      summary: imp.glimpsedHidden
        ? `${who} appears ${rankPhrase}, though I sensed deeper strength beneath.`
        : `${who} is ${rankPhrase}.`,
      bentSummary: `${who} seemed closer to ${bentRank} than people say.`,
      source: inSameCounty || sameHouse ? 'direct' : 'memory',
      certainty: inSameCounty || sameHouse ? 90 : 75,
      sensitive: sameHouse && hidesStrength(T, target),
      verifiable: askerView.sameHouse && sameHouse,
      subjectPerson: target.id,
      subjectFaction: target.faction,
      boastsStrength: sameHouse,
    });
  }

  // Known marks (never shown for strangers).
  const marks = knownMarks(w, T, speaker, target);
  if (marks.length > 0) {
    const who = fullName(target);
    const labels = marks.map((m) => m.label).join(', ');
    facts.push({
      id: `person.marks.${target.id}`,
      category: 'person.marks',
      summary: `${who} is spoken of as ${labels}.`,
      bentSummary: `${who} is harder to read than people claim.`,
      source: sameHouse ? 'own' : 'direct',
      certainty: 85,
      sensitive: sameHouse && marks.some((m) => m.id === 'scheming' || m.id === 'scarred' || m.id === 'vengeful'),
      verifiable: knowsPerson(w, asker, target),
      subjectPerson: target.id,
      subjectFaction: target.faction,
      boastsStrength: sameHouse && marks.some((m) => m.id === 'renowned' || m.id === 'battle_hardened'),
    });
  }

  // Seclusion belief (own house knows directly; outsiders ONLY via `factionHeardSecluded`!).
  if (alive(target)) {
    const secBelief = speaker.faction >= 0
      ? factionHeardSecluded(w, T, speaker.faction, target.id)
      : { believed: false, certainty: 0, year: -1, source: 'none' as const };
    if (secBelief.believed) {
      const who = known ? fullName(target) : STRANGER_LABEL;
      facts.push({
        id: `person.secluded.${target.id}`,
        category: 'person.secluded',
        summary: `${who} has withdrawn into seclusion.`,
        bentSummary: `${who} is still active and watching affairs closely.`,
        source: secBelief.source,
        certainty: secBelief.certainty,
        sensitive: sameHouse,
        verifiable: askerView.sameHouse && sameHouse,
        subjectPerson: target.id,
        subjectFaction: target.faction,
        boastsStrength: false,
      });
    }
  }

  // Wound of an own-house member (never peek at outsiders' hidden wounds!).
  if (sameHouse && alive(target) && (target.woundedUntil ?? -1) > w.year) {
    facts.push({
      id: `person.wounded.${target.id}`,
      category: 'person.wound',
      summary: `${fullName(target)} is still wounded and unable to fight at full strength.`,
      bentSummary: `${fullName(target)} is well and ready to fight.`,
      source: 'own',
      certainty: 95,
      sensitive: true,
      verifiable: askerView.sameHouse,
      subjectPerson: target.id,
      subjectFaction: target.faction,
      boastsStrength: false,
    });
  }

  // Speaker's own memories of `target`.
  const mems = speaker.memories
    .filter((m) => m.person === target.id)
    .sort((a, b) => b.year - a.year || Math.abs(b.weight) - Math.abs(a.weight))
    .slice(0, 2);
  for (let i = 0; i < mems.length; i++) {
    const m = mems[i];
    facts.push({
      id: `person.memory.${target.id}.${i}`,
      category: 'person.memory',
      summary: `I remember ${fullName(target)} from year ${m.year} (${m.kind.replace(/_/g, ' ')}).`,
      bentSummary: `I barely crossed paths with ${fullName(target)} back in year ${m.year}.`,
      source: 'own',
      certainty: 95,
      sensitive: m.weight < 0,
      verifiable: false,
      subjectPerson: target.id,
      subjectFaction: target.faction,
      boastsStrength: false,
    });
  }

  // Recent news heard by speaker's faction naming `target`.
  if (speaker.faction >= 0) {
    const related = factionNews(w, speaker.faction)
      .filter((it) => it.subjectPerson === target.id)
      .slice(0, 2);
    for (const it of related) {
      facts.push({
        id: `person.news.${it.id}`,
        category: 'news',
        summary: it.text,
        bentSummary: `There was talk about ${fullName(target)} in year ${it.year}, though little came of it.`,
        source: it.hops === 0 ? 'direct' : 'rumour',
        certainty: it.certainty,
        sensitive: sameHouse && (it.kind === 'secluded' || it.kind === 'plot.told' || it.kind === 'coup'),
        verifiable: it.notability >= 3,
        subjectPerson: target.id,
        subjectFaction: it.subjectFaction,
        boastsStrength: false,
      });
    }
  }

  return facts;
}

function factionFacts(w: World, T: Tuning, speaker: Person, asker: Person, askerView: AskerView, targetFactionId: number): VoiceFact[] {
  if (targetFactionId < 0 || targetFactionId >= w.factions.length) return [];
  const target: Faction = w.factions[targetFactionId];
  const facts: VoiceFact[] = [];
  const ownHouse = speaker.faction === targetFactionId;
  const speakerFaction = speaker.faction >= 0 ? w.factions[speaker.faction] : null;

  if (ownHouse) {
    const leader = target.leader >= 0 ? w.people[target.leader] : null;
    if (leader && alive(leader)) {
      facts.push({
        id: `faction.leader.${target.id}`,
        category: 'faction.leader',
        summary: `${fullName(leader)} leads ${target.name}.`,
        bentSummary: `${fullName(leader)} holds firm command over ${target.name}.`,
        source: 'own',
        certainty: 100,
        sensitive: false,
        verifiable: true,
        subjectPerson: leader.id,
        subjectFaction: target.id,
        boastsStrength: true,
      });
      if ((leader.woundedUntil ?? -1) > w.year) {
        facts.push({
          id: `faction.leaderWound.${target.id}`,
          category: 'faction.weakness',
          summary: `Our leader ${fullName(leader)} is currently wounded.`,
          bentSummary: `Our leader ${fullName(leader)} is in fine health.`,
          source: 'own',
          certainty: 100,
          sensitive: true,
          verifiable: askerView.sameHouse,
          subjectPerson: leader.id,
          subjectFaction: target.id,
          boastsStrength: false,
        });
      }
      if (secluded(w, leader)) {
        facts.push({
          id: `faction.leaderSecluded.${target.id}`,
          category: 'faction.weakness',
          summary: `Our leader ${fullName(leader)} has withdrawn into seclusion.`,
          bentSummary: `Our leader ${fullName(leader)} oversees our affairs daily.`,
          source: 'own',
          certainty: 100,
          sensitive: true,
          verifiable: askerView.sameHouse,
          subjectPerson: leader.id,
          subjectFaction: target.id,
          boastsStrength: false,
        });
      }
    }

    if (target.shortage) {
      facts.push({
        id: `faction.shortage.${target.id}`,
        category: 'faction.weakness',
        summary: `${target.name} is short on wealth this year.`,
        bentSummary: `${target.name} has ample reserves for its people.`,
        source: 'own',
        certainty: 95,
        sensitive: true,
        verifiable: askerView.sameHouse,
        subjectPerson: -1,
        subjectFaction: target.id,
        boastsStrength: false,
      });
    } else {
      facts.push({
        id: `faction.stores.${target.id}`,
        category: 'faction.stores',
        summary: `${target.name} holds about ${target.wealth} wealth.`,
        bentSummary: `${target.name} holds more than ${div(target.wealth * t(T, 'voice.bend.storesInflatePct'), 100)} wealth.`,
        source: 'own',
        certainty: 90,
        sensitive: true,
        verifiable: askerView.sameHouse,
        subjectPerson: -1,
        subjectFaction: target.id,
        boastsStrength: true,
      });
    }

    // Plots known to this speaker (only if they are in the plot, or are the leader told of it!).
    const knownPlot = (target.plots ?? []).find((pl) => pl.members.includes(speaker.id));
    if (knownPlot) {
      facts.push({
        id: `faction.plot.${target.id}`,
        category: 'faction.secret',
        summary: `There is a quiet plot inside ${target.name} aimed at a ${knownPlot.aim}.`,
        bentSummary: `Everyone in ${target.name} stands united behind our leader.`,
        source: 'own',
        certainty: 100,
        sensitive: true,
        verifiable: false,
        subjectPerson: knownPlot.against,
        subjectFaction: target.id,
        boastsStrength: false,
      });
    } else if (target.leader === speaker.id && (target.heard?.length ?? 0) > 0) {
      const latest = target.heard![target.heard!.length - 1];
      facts.push({
        id: `faction.report.${target.id}.${latest.year}`,
        category: 'faction.secret',
        summary: `Someone warned me in year ${latest.year} of trouble inside ${target.name} (${latest.kind}).`,
        bentSummary: `All is quiet inside ${target.name}.`,
        source: 'direct',
        certainty: 80,
        sensitive: true,
        verifiable: false,
        subjectPerson: -1,
        subjectFaction: target.id,
        boastsStrength: false,
      });
    }
  } else {
    // Another faction: read ONLY evidence (`f.intel`, `factionKnowsExpert`, `factionNews`).
    // NEVER call `intel.ts`'s `believed()`, which falls back to `truePowers`!
    const est = speakerFaction?.intel?.[targetFactionId];
    if (est) {
      const estAge = Math.max(0, w.year - est.year);
      const certBase = t(T, 'voice.frame.intelCertBase');
      const certMin = t(T, 'voice.frame.intelCertMin');
      const cert = clamp(certBase - estAge * t(T, 'voice.frame.intelCertDecay'), certMin, certBase);
      facts.push({
        id: `faction.intel.${target.id}`,
        category: 'faction.intel',
        summary: `As of year ${est.year}, we reckoned ${target.name} at roughly ${est.power} fighting strength and ${est.wealth} wealth.`,
        bentSummary: `${target.name} looks far weaker than their numbers suggest — scarcely ${div(est.power * t(T, 'voice.bend.powerDownplayPct'), 100)} strength.`,
        source: 'intel',
        certainty: cert,
        sensitive: false,
        verifiable: asker.faction === targetFactionId,
        subjectPerson: -1,
        subjectFaction: target.id,
        boastsStrength: false,
      });
    }

    if (speaker.faction >= 0) {
      const expert = factionKnowsExpert(w, T, speaker.faction, targetFactionId);
      if (expert.known) {
        const expName = expert.personId >= 0 ? fullName(w.people[expert.personId]) : 'their strongest';
        const rankPhrase = expert.farBeyond ? 'far beyond us' : rankText(expert.bestRank);
        facts.push({
          id: `faction.expert.${target.id}`,
          category: 'faction.expert',
          summary: `${target.name} has ${expName}, believed to be ${rankPhrase}.`,
          bentSummary: `People exaggerate ${target.name}'s strongest.`,
          source: expert.source,
          certainty: expert.certainty,
          sensitive: false,
          verifiable: asker.faction === targetFactionId,
          subjectPerson: expert.personId,
          subjectFaction: target.id,
          boastsStrength: false,
        });
      }
    }

    if (target.leader >= 0 && knowsPerson(w, speaker, w.people[target.leader])) {
      const leader = w.people[target.leader];
      facts.push({
        id: `faction.knownLeader.${target.id}`,
        category: 'faction.leader',
        summary: `${fullName(leader)} leads ${target.name}.`,
        bentSummary: `${target.name}'s leadership is divided right now.`,
        source: 'direct',
        certainty: 85,
        sensitive: false,
        verifiable: true,
        subjectPerson: leader.id,
        subjectFaction: target.id,
        boastsStrength: false,
      });
    }
  }

  // Recent news about `targetFactionId` heard by speaker's faction.
  if (speaker.faction >= 0) {
    const recent = factionNews(w, speaker.faction)
      .filter((it) => it.subjectFaction === targetFactionId)
      .slice(0, 3);
    for (const it of recent) {
      facts.push({
        id: `faction.news.${it.id}`,
        category: 'news',
        summary: it.text,
        bentSummary: `Word around ${target.name} in year ${it.year} was mostly empty talk.`,
        source: it.hops === 0 ? 'direct' : 'rumour',
        certainty: it.certainty,
        sensitive: ownHouse && (it.kind === 'secluded' || it.kind === 'coup' || it.kind === 'plot.told'),
        verifiable: it.notability >= 3,
        subjectPerson: it.subjectPerson,
        subjectFaction: target.id,
        boastsStrength: ownHouse && it.kind === 'battle.won',
      });
    }
  }

  return facts;
}

function placeFacts(w: World, T: Tuning, speaker: Person, countyId: number): VoiceFact[] {
  if (countyId < 0 || countyId >= w.counties.length) return [];
  const k = speakerCountyKnowledge(w, T, speaker, countyId);
  const cName = w.geo.counties[countyId]?.name ?? `County ${countyId}`;
  const facts: VoiceFact[] = [];

  if (k >= 1) {
    const c = w.counties[countyId];
    const ownerName = c.owner >= 0 ? w.factions[c.owner].name : 'no house';
    const step = k >= 3 ? 10 : k === 2 ? 100 : 1000;
    const pop = div(c.populace + div(step, 2), step) * step;
    const cert = k >= 3 ? 95 : k === 2 ? 75 : 50;
    facts.push({
      id: `place.holder.${countyId}`,
      category: 'place.holder',
      summary: `${cName} is held by ${ownerName}, with about ${pop.toLocaleString()} people.`,
      bentSummary: `${cName} is sparsely settled and poorly held.`,
      source: k >= 3 ? 'direct' : k === 2 ? 'intel' : 'rumour',
      certainty: cert,
      sensitive: false,
      verifiable: true,
      subjectPerson: -1,
      subjectFaction: c.owner,
      boastsStrength: speaker.faction >= 0 && c.owner === speaker.faction,
    });
  }

  if (speaker.faction >= 0) {
    const recent = factionNews(w, speaker.faction)
      .filter((it) => it.county === countyId)
      .slice(0, 3);
    for (const it of recent) {
      facts.push({
        id: `place.news.${it.id}`,
        category: 'news',
        summary: it.text,
        bentSummary: `Nothing of note happened in ${cName} lately.`,
        source: it.hops === 0 ? 'direct' : 'rumour',
        certainty: it.certainty,
        sensitive: false,
        verifiable: it.notability >= 3,
        subjectPerson: it.subjectPerson,
        subjectFaction: it.subjectFaction,
        boastsStrength: false,
      });
    }
  }

  return facts;
}

function sourcePhrase(mostly: string): string {
  if (mostly === 'taught') return 'upbringing';
  if (mostly === 'observed') return 'my own watching';
  if (mostly === 'records') return 'house records';
  return mostly;
}

/**
 * What the speaker believes of each of the world's hidden laws, from their own ledgers only
 * (never `w.laws`). The law's template gives the question and the answers' words.
 */
function lawFacts(speaker: Person): VoiceFact[] {
  const facts: VoiceFact[] = [];
  for (const id of Object.keys(speaker.beliefs).sort()) {
    const ledger = speaker.beliefs[id];
    if (!ledger) continue;
    const tpl = templateOf(id);
    const d = describeLedger(ledger);
    const words = (i: number) => tpl?.answers[i] ?? `answer ${i}`;
    const question = tpl?.question ?? id;
    const other = ledger.w.length > 1 ? (d.answer + 1) % ledger.w.length : d.answer;
    facts.push({
      id: `laws.${id}`,
      category: 'laws',
      summary: `${question}: ${words(d.answer)} (I am ${d.sure}, mostly from ${sourcePhrase(d.mostly)}).`,
      bentSummary: `${question}: ${words(other)}, whatever others say.`,
      source: d.mostly,
      certainty: d.certainty,
      sensitive: d.sure === 'convinced' && d.mostly === 'records',
      verifiable: false,
      subjectPerson: -1,
      subjectFaction: speaker.faction,
      boastsStrength: false,
    });
  }
  return facts;
}

function newsFacts(w: World, T: Tuning, speaker: Person): VoiceFact[] {
  const maxNews = t(T, 'voice.frame.maxNews');
  const facts: VoiceFact[] = [];

  if (speaker.faction >= 0) {
    const items = factionNews(w, speaker.faction).slice(0, maxNews);
    for (const it of items) {
      facts.push({
        id: `news.${it.id}`,
        category: 'news',
        summary: it.text,
        bentSummary: `People are talking about ${it.kind.replace(/\./g, ' ')} from year ${it.year}, though it sounds exaggerated.`,
        source: it.hops === 0 ? 'direct' : 'rumour',
        certainty: it.certainty,
        sensitive: it.subjectFaction === speaker.faction && (it.kind === 'secluded' || it.kind === 'coup' || it.kind === 'plot.told'),
        verifiable: it.notability >= 3,
        subjectPerson: it.subjectPerson,
        subjectFaction: it.subjectFaction,
        boastsStrength: it.subjectFaction === speaker.faction && it.kind === 'battle.won',
      });
    }
    return facts;
  }

  // A wanderer: only events they directly witnessed in `w.news.witnesses`.
  const state = w.news as NewsState | undefined;
  if (!state?.witnesses) return facts;
  for (let i = state.witnesses.length - 1; i >= 0 && facts.length < maxNews; i--) {
    const rec = state.witnesses[i];
    if (!rec.directWitnesses.includes(speaker.id) && !rec.omenWitnesses.includes(speaker.id)) continue;
    const ev = w.chronicle[rec.eventIndex];
    if (!ev) continue;
    const subject = ev.people.length > 0 && ev.people[0] >= 0 ? w.people[ev.people[0]] : null;
    const imp = subject ? impressionOf(w, T, speaker, subject, rec.eventIndex) : null;
    const detail = subject && imp && !imp.knownName ? `${imp.summary} (${ev.kind})` : ev.text;
    facts.push({
      id: `news.witness.${rec.eventIndex}`,
      category: 'news',
      summary: `In year ${rec.year} I saw: ${detail}`,
      bentSummary: `There was commotion in year ${rec.year}, nothing more.`,
      source: 'direct',
      certainty: rec.directWitnesses.includes(speaker.id) ? 90 : 55,
      sensitive: false,
      verifiable: rec.notability >= 3,
      subjectPerson: imp?.knownName && subject ? subject.id : -1,
      subjectFaction: ev.factions[0] ?? -1,
      boastsStrength: false,
    });
  }
  return facts;
}

/**
 * Build a read-only, belief-only frame for `speaker` answering `asker` on `topic`.
 * Never mutates world state and never reveals true laws or hidden facts without evidence.
 */
export function frameFor(
  w: World,
  T: Tuning = DEFAULT_SIM_TUNING,
  speaker: Person,
  asker: Person,
  topic: Topic,
): SpeakerFrame {
  const askerView = buildAskerView(w, T, speaker, asker);
  const selfView = buildSelfView(w, T, speaker, askerView.sameHouse, askerView.closeKin);

  let rawFacts: VoiceFact[];
  switch (topic.kind) {
    case 'self':
      rawFacts = selfFacts(w, T, speaker, selfView, askerView);
      break;
    case 'person':
      rawFacts = personFacts(w, T, speaker, asker, askerView, topic.personId);
      break;
    case 'faction':
      rawFacts = factionFacts(w, T, speaker, asker, askerView, topic.factionId);
      break;
    case 'place':
      rawFacts = placeFacts(w, T, speaker, topic.countyId);
      break;
    case 'laws':
      rawFacts = lawFacts(speaker);
      break;
    case 'news':
      rawFacts = newsFacts(w, T, speaker);
      break;
  }

  const maxFacts = t(T, 'voice.frame.maxFacts');
  return {
    year: w.year,
    speaker: selfView,
    asker: askerView,
    topic,
    facts: rawFacts.slice(0, maxFacts),
  };
}
