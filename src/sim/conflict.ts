// Battles, raids and conquest (docs/02 §7.7, Fix 3). Abstract: power is dominated by
// rank, each rank about four times the one below; numbers and home ground help.
//
// Fix 3: Allies no longer add phantom strength without deciding or marching. Each ally
// decides whether to answer the call (`answersCall`), and only free fighters who can
// physically march the travel distance in time arrive and fight (tracked via `src/sim/actions/`).
// Raid loot and destroyed faction treasuries move strictly through conserved wealth accounting.

import type { Faction, Person, World } from './types.ts';
import { cursor, div, clamp, rand } from './util.ts';
import { t, type Tuning } from './tuning.ts';
import { age, alive, members, fullName } from './people.ts';
import { record } from './chronicle.ts';
import { die, relation, remember } from './life.ts';
import { learnFromBattle } from './intel.ts';
import { acclaim, acclaimBattle } from './standing.ts';
import { personPower } from './power.ts';
import { travelDays, UNREACHABLE } from './reach.ts';
import { absent, secluded } from './seclusion.ts';
import { undergo } from './temper.ts';
import { isCommitted, startAction, transferWealth } from './actions/index.ts';

export interface Force {
  fighters: Person[];
  total: number;
  best: number; // highest rank among fighters
}

/** Where a fight is, and who is in it: without it, a faction's whole strength. */
export interface Muster {
  county: number;
  side: 'attack' | 'defend';
  willing?: Set<number>; // experts who chose this fight themselves
}

/**
 * Who can fight. With a muster, only those who can be there (docs/05 §6.2): defenders who live
 * within a few days of the battle, attackers who can march to it, but not the stewards who hold
 * their counties. Experts keep to their training: they defend only the county they live in,
 * and march only to a fight they chose. Levies come from the side's counties near the battle.
 */
export function force(w: World, T: Tuning, f: number, at?: Muster): Force {
  // The secluded and those on the road fight in no battle: their people are without them (docs/06 §3.5–3.6).
  const grown = t(T, 'life.adultAge');
  let fighters = members(w, f).filter((p) => p.rank >= 1 && age(w, p) >= grown && !absent(w, p));
  const near = at ? travelDays(w, at.county) : null;
  if (at && near) {
    const expert = t(T, 'duel.minRank');
    const holding = new Set(w.counties.filter((c) => c.owner === f && c.steward >= 0).map((c) => c.steward));
    const reach = t(T, at.side === 'defend' ? 'muster.days' : 'muster.marchDays');
    fighters = fighters.filter((p) => {
      if (p.rank >= expert) return at.side === 'defend' ? p.county === at.county : !!at.willing?.has(p.id) && near[p.county] <= reach;
      if (at.side === 'attack' && holding.has(p.id)) return false;
      return near[p.county] <= reach;
    });
  }
  let total = 0;
  let best = 0;
  for (const p of fighters) {
    total += personPower(w, T, p);
    if (p.rank > best) best = p.rank;
  }
  const levyReach = t(T, 'muster.days');
  for (const c of w.counties) if (c.owner === f && (!near || near[c.id] <= levyReach)) total += div(c.populace, t(T, 'combat.levyPerPopulace'));
  return { fighters, total, best };
}

export const powerOf = (w: World, T: Tuning, f: number) => force(w, T, f).total;

/**
 * Does `ally` decide to answer `caller`'s call to defend against `against`?
 * Placeholder decision from relation, war obligations and leader temperament until
 * the simulation agent provides `answersCall(w, T, ally, caller, against)` in docs/14 B4.
 */
export function answersCall(w: World, T: Tuning, ally: Faction, caller: Faction, against: number): boolean {
  if (ally.ended >= 0 || ally.id === caller.id || ally.id === against) return false;
  const relToCaller = ally.relations[caller.id];
  if (!relToCaller?.alliance) return false;
  // Will not march against another sworn ally.
  if (ally.relations[against]?.alliance) return false;
  if (relToCaller.war) return false;
  const minRel = t(T, 'combat.allyMinRelation');
  const leader = ally.leader >= 0 ? w.people[ally.leader] : null;
  // Loyal leaders stand by allies more readily; prudent leaders in shortage hesitate.
  const loyaltyShift = leader ? div(leader.personality.loyalty - 50, 2) : 0;
  const shortagePenalty = ally.shortage ? 15 : 0;
  return relToCaller.value + loyaltyShift - shortagePenalty >= minRel;
}

export interface AlliedMobilization {
  power: number;
  fighters: Person[];
  aidedFactions: number[];
  lateFactions: number[];
  refusedFactions: number[];
}

/**
 * Fix 3: Ask each sworn ally to aid `defender` at `county`.
 * Each ally decides (`answersCall`), and only free, non-steward, non-absent fighters who can
 * physically march the road distance within the warning window (`allyRaidDays` / `allyWarDays`)
 * actually arrive and contribute power. Allies too far away arrive too late and add 0 power.
 */
export function mobilizeAllies(
  w: World,
  T: Tuning,
  defender: Faction,
  attacker: number,
  county: number,
  kind: 'raid' | 'war',
): AlliedMobilization {
  const out: AlliedMobilization = {
    power: 0,
    fighters: [],
    aidedFactions: [],
    lateFactions: [],
    refusedFactions: [],
  };

  const allyIds = Object.entries(defender.relations)
    .filter(([k, r]) => r.alliance && w.factions[Number(k)]?.ended < 0 && Number(k) !== attacker)
    .map(([k]) => Number(k))
    .sort((a, b) => a - b);

  if (allyIds.length === 0) return out;

  const near = travelDays(w, county);
  const maxDays = t(T, kind === 'raid' ? 'combat.allyRaidDays' : 'combat.allyWarDays');
  const grown = t(T, 'life.adultAge');
  const expert = t(T, 'duel.minRank');
  const share = t(T, 'combat.allyShare');

  for (let i = 0; i < allyIds.length; i++) {
    const ally = w.factions[allyIds[i]];
    if (ally.relations[attacker]?.alliance) continue;

    let arrived: Person[] = [];
    const rec = startAction(
      w,
      T,
      {
        kind: 'ally_march',
        actorKind: 'faction',
        actorId: ally.id,
        targetKind: 'county',
        targetId: county,
        durationTicks: 0,
        data: { caller: defender.id, attacker, kind },
      },
      {
        evaluate(world, tuning) {
          return answersCall(world, tuning, ally, defender, attacker);
        },
        checkInterrupt(world) {
          const holding = new Set(world.counties.filter((c) => c.owner === ally.id && c.steward >= 0).map((c) => c.steward));
          // Only free, non-absent, non-steward, non-expert fighters within marching distance arrive in time.
          arrived = members(world, ally.id).filter(
            (p) =>
              p.rank >= 1 &&
              p.rank < expert &&
              age(world, p) >= grown &&
              !absent(world, p) &&
              !holding.has(p.id) &&
              !isCommitted(world, 'person', p.id) &&
              near[p.county] < UNREACHABLE &&
              near[p.county] <= maxDays,
          );
          if (arrived.length === 0) return 'arrived_too_late';
          return null;
        },
        resolve(world, tuning) {
          let rawPower = 0;
          for (let j = 0; j < arrived.length; j++) rawPower += personPower(world, tuning, arrived[j]);
          out.power += div(rawPower * share, 100);
          out.fighters.push(...arrived);
          out.aidedFactions.push(ally.id);
          return 'aided';
        },
        consequences(world) {
          record(world, 'ally.aided', { factions: [ally.id, defender.id], county, x: arrived.length, notability: 1 });
        },
        onInterrupt(world, _tuning, _r, reason) {
          if (reason === 'declined') {
            out.refusedFactions.push(ally.id);
            record(world, 'ally.refused', { factions: [ally.id, defender.id], county, notability: 1 });
          } else if (reason === 'arrived_too_late') {
            out.lateFactions.push(ally.id);
            record(world, 'ally.late', { factions: [ally.id, defender.id], county, notability: 1 });
          }
        },
      },
    );
    void rec;
  }

  return out;
}

function casualties(w: World, T: Tuning, side: Force, lost: boolean, enemy: Force, enemyFaction: number, county: number, key: number): number {
  let dead = 0;
  const killer = enemy.fighters.slice().sort((a, b) => b.rank - a.rank || a.id - b.id)[0];
  for (const p of side.fighters) {
    let chance = t(T, lost ? 'combat.deathLoser' : 'combat.deathWinner') * 100; // in hundredths of a percent
    for (let r = enemy.best; r < p.rank; r++) chance = div(chance * (100 - t(T, 'combat.rankShield')), 100);
    if (p.rank < enemy.best) chance = Math.min(t(T, 'combat.deathOutmatchedMax') * 100, chance * (1 + enemy.best - p.rank));
    if (rand(w.seed, 'COMBAT/death', key, p.id) % 10000 < chance) {
      die(w, T, p, 'battle', { killer: killer?.id, enemy: enemyFaction, county });
      dead++;
    }
  }
  return dead;
}

export interface BattleResult {
  won: boolean;
  attackerDead: number;
  defenderDead: number;
}

/** The strongest fighter on a side. */
const champion = (w: World, T: Tuning, side: Force) => side.fighters.slice().sort((x, y) => personPower(w, T, y) - personPower(w, T, x) || x.id - y.id)[0];

/**
 * When both sides field someone of `duel.minRank` or above, the two best
 * meet first. Strength decides, with luck; within a rank the odds are close.
 * The land around is laid waste. Unless the winner clearly outclassed the loser,
 * the winner is wounded too. The loser dies or flees badly hurt, and is out of
 * the battle.
 */
function highDuel(w: World, T: Tuning, a: Faction, d: Faction, A: Force, D: Force, county: number, key: number): void {
  const r = duel(w, T, champion(w, T, A), champion(w, T, D), county, key);
  const lf = r.loser.faction === a.id ? a : d;
  // The loser is out of this battle, dead or fled.
  for (const side of [A, D]) {
    if (!side.fighters.includes(r.loser)) continue;
    side.fighters = side.fighters.filter((p) => p !== r.loser);
    side.total = side.fighters.reduce((s, p) => s + personPower(w, T, p), 0) + levy(w, T, lf.id, county);
    side.best = side.fighters.reduce((m, p) => Math.max(m, p.rank), 0);
  }
  record(w, 'duel.high', { people: [r.winner.id, r.loser.id], factions: [r.winner.faction, r.loser.faction], county, x: r.outcome, notability: 3 });
}

/**
 * Two experts fight (docs/05 §6.1). Strength decides, with luck; within a rank the odds are close.
 * The land around is laid waste. Unless the winner clearly outclassed the loser, the winner is
 * wounded too. The loser dies or flees badly hurt. Used in battles and in contests over treasures.
 */
export function duel(w: World, T: Tuning, x: Person, y: Person, county: number, key: number): { winner: Person; loser: Person; fatal: boolean; outcome: string } {
  const px = Math.max(1, personPower(w, T, x));
  const py = Math.max(1, personPower(w, T, y));
  const xWins = rand(w.seed, 'DUEL', key) % 1000 < div(px * 1000, px + py);
  const [win, lose] = xWins ? [x, y] : [y, x];
  const clear = Math.max(px, py) * 100 >= Math.min(px, py) * t(T, 'duel.clearPercent');
  const fatal = rand(w.seed, 'DUEL/death', key) % 100 < t(T, clear ? 'duel.deathClear' : 'duel.deathClose');
  const wound = (p: Person) => {
    p.wounds = (p.wounds ?? 0) + 1;
    p.woundedUntil = w.year + t(T, 'duel.woundYears');
    undergo(p, 'wounded');
  };
  if (!clear) wound(win);
  if (fatal) die(w, T, lose, 'duel', { killer: win.id, enemy: win.faction, county });
  else wound(lose);
  devastate(w, T, county, key);
  const outcome = `${fatal ? `${fullName(lose)} fell` : `${fullName(lose)} fled, gravely hurt`}${clear ? '' : `, and ${fullName(win)} was wounded`}`;
  return { winner: win, loser: lose, fatal, outcome };
}

const levy = (w: World, T: Tuning, f: number, county: number) => {
  const near = travelDays(w, county);
  return w.counties.reduce((s, c) => (c.owner === f && near[c.id] <= t(T, 'muster.days') ? s + div(c.populace, t(T, 'combat.levyPerPopulace')) : s), 0);
};

/** A fight between experts lays waste to the land: the county most, its neighbours less. */
function devastate(w: World, T: Tuning, county: number, key: number): void {
  for (const id of [county, ...w.adjacency[county]]) {
    const c = w.counties[id];
    const pct = t(T, id === county ? 'duel.devastation' : 'duel.devastationNear');
    c.populace -= div(c.populace * pct, 100);
    c.unrest = clamp(c.unrest + div(t(T, 'duel.unrest') * pct, 100), 0, 100);
  }
}

export function battle(w: World, T: Tuning, a: Faction, d: Faction, county: number, kind: 'raid' | 'war', why: string, willing: Set<number> = new Set()): BattleResult {
  const key = rand(w.seed, 'BATTLE', w.year, w.tick, a.id, d.id, county);
  const A = force(w, T, a.id, { county, side: 'attack', willing });
  const D = force(w, T, d.id, { county, side: 'defend' });
  if (w.living.some((p) => p.faction === d.id && p.county === county && p.rank >= t(T, 'duel.minRank') && secluded(w, p) && alive(p))) w.stats['battle.expertSecluded'] = (w.stats['battle.expertSecluded'] ?? 0) + 1;
  const minRank = t(T, 'duel.minRank');
  const aBest = A.best;
  const dBest = D.best;
  if (A.best >= minRank && D.best >= minRank) highDuel(w, T, a, d, A, D, county, key);
  const allied = mobilizeAllies(w, T, d, a.id, county, kind);
  const home = w.counties[county].owner === d.id ? 100 + t(T, 'combat.defence') : 100;
  const attack = Math.max(1, A.total);
  const defend = Math.max(1, div(D.total * home, 100) + allied.power);
  const aChance = div(attack * 1000, attack + defend);
  const won = rand(w.seed, 'BATTLE/roll', key) % 1000 < aChance;
  learnFromBattle(w, a, d, A.total, D.total, aBest, dBest, T);
  const attackerDead = casualties(w, T, A, !won, D, d.id, county, key);
  const defenderDead = casualties(w, T, D, won, A, a.id, county, key + 1);
  // Marched allied fighters face real battle experience and risks too.
  if (allied.fighters.length > 0) {
    const allyForce: Force = { fighters: allied.fighters, total: allied.power, best: allied.fighters.reduce((m, p) => Math.max(m, p.rank), 0) };
    casualties(w, T, allyForce, won, A, a.id, county, key + 2);
    for (const p of allied.fighters) if (alive(p)) undergo(p, won ? 'battle.lost' : 'battle.won');
  }
  acclaimBattle(T, a, d, won, kind, aChance, attackerDead, defenderDead);
  // Each side thinks worse of the other, and worse still for its own dead.
  for (const [x, y, ownDead] of [
    [a, d, attackerDead],
    [d, a, defenderDead],
  ] as [Faction, Faction, number][]) {
    const r = relation(w, x.id, y.id);
    r.value = clamp(r.value + (kind === 'raid' ? t(T, 'relation.raid') : 0) + ownDead * t(T, 'relation.death'), -100, 100);
  }
  // Those who fought and lived carry it with them.
  for (const p of A.fighters) if (alive(p)) undergo(p, won ? 'battle.won' : 'battle.lost');
  for (const p of D.fighters) if (alive(p)) undergo(p, won ? 'battle.lost' : 'battle.won');
  // The defenders' people remember who came for them.
  for (const p of D.fighters) if (alive(p)) remember(T, p, { year: w.year, kind: 'humiliated', person: a.leader, faction: a.id, weight: -t(T, won ? 'memory.defeated' : 'memory.repelled') });
  const dead = attackerDead + defenderDead;
  const toll = dead ? `; ${dead} ${dead === 1 ? 'fighter' : 'fighters'} died` : '';
  const notability = kind === 'war' ? 2 : attackerDead + defenderDead > 0 ? 2 : 1;
  w.counties[county].lastRaided = w.year;
  if (kind === 'raid') {
    if (won) {
      const requestedLoot = div(d.wealth * t(T, 'combat.loot'), 100);
      const loot = transferWealth(w, { kind: 'faction', id: d.id }, { kind: 'faction', id: a.id }, requestedLoot, 'raid_loot');
      record(w, 'raid', { factions: [a.id, d.id], county, x: loot ? `, carrying off ${loot} wealth${toll}` : toll, why, notability });
    } else record(w, 'raid.repelled', { factions: [a.id, d.id], county, why, notability });
    return { won, attackerDead, defenderDead };
  }
  if (won) {
    record(w, 'battle.won', { factions: [a.id, d.id], county, x: toll, why, notability });
    if (w.counties[county].owner === d.id) takeCounty(w, T, a, d, county);
  } else record(w, 'battle.lost', { factions: [a.id, d.id], county, x: toll, why, notability });
  return { won, attackerDead, defenderDead };
}

export function takeCounty(w: World, T: Tuning, a: Faction, d: Faction, county: number): void {
  w.counties[county].owner = a.id;
  w.counties[county].unrest = Math.max(w.counties[county].unrest, t(T, 'unrest.conquest'));
  if (a.seat < 0) a.seat = county;
  record(w, 'county.taken', { factions: [a.id, d.id], county, notability: 2 });
  acclaim(T, a, t(T, 'renown.county'));
  acclaim(T, d, -t(T, 'renown.county'));
  if (d.seat === county) {
    const rest = w.counties.filter((c) => c.owner === d.id).map((c) => c.id);
    d.seat = rest.length ? rest[0] : -1;
    for (const p of w.living) if (alive(p) && p.faction === d.id && p.county === county) p.county = d.seat >= 0 ? d.seat : county;
  }
  // A faction with no land and no one left who can fight is finished.
  const left = force(w, T, d.id);
  if (d.seat < 0 && left.fighters.length === 0) {
    d.ended = w.year;
    d.endReason = `destroyed by ${a.name}`;
    if (d.wealth > 0) {
      transferWealth(w, { kind: 'faction', id: d.id }, { kind: 'faction', id: a.id }, d.wealth, 'conquest_treasury');
    }
    for (const p of w.living) if (alive(p) && p.faction === d.id) p.faction = -1;
    record(w, 'absorbed', { factions: [d.id, a.id], county, notability: 3 });
  }
}

export { cursor };
