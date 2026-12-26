# 00: North Star. Read this first.

> **Status:** kept from the project this core came from, with its setting taken out (Dec 2026). The goal and the method are the core's. A project built on it adds its own setting (`docs/17`).

> **We are building a world that is truly simulated.** Everything else in this repository serves that goal. When a design choice or a line of code conflicts with it, the goal wins.

The owner's words: an aggressive faction can become peaceful if a peaceful leader is chosen. Things change and are nuanced. Organizations exist, but they are made of individuals with their own ideas, as in Dwarf Fortress.

---

## 1. What "truly simulated" means here

- **The world is made of individuals.** An order, a family or a mercenary company is its people: a leader, a council and members. Each has a personality, goals, memories, relationships and beliefs. The organization does what its people decide.
  - An aggressive order that chooses a peaceful master turns peaceful. It may turn again under the next one, or split if the hawks will not accept it.
  - A faction's policy is whoever wins the argument inside it. The losers remember: they may leave, plot or wait.
- **Nothing is fixed because a type says so.** No code says "cruel orders kill", "the old scheme" or "only rank X knows the truth". People behave as they do because of who they are, what they want, what they believe and what situation they are in. Change any of these, and the behaviour changes.
- **Knowledge comes from evidence.** Nobody is handed the truth. People believe what they were taught, what they saw and what they could read. Rank sharpens the senses and grants nothing (`03` §6).
- **The player has no special powers.** The player's family is one faction among many, under the same rules. Anyone the player can reach can be asked, traded with, married or attacked. They respond as themselves. **There is no free lunch.**
- **The world does not wait.** It moves whether or not the player is watching, and most of what happens has nothing to do with the player.

## 2. The world is a mystery to the player

The owner's words: to the player, the world should feel mysterious. Things truly happen in the background; the player hears only rumours and signs, and makes their own theory.

- **The player learns as anyone learns.** What reaches them is what their people saw, heard or were told: rumours, signs, reports. A rumour can be true or false, old or new. The player sees the same evidence an NPC in their place would see, and nothing more (`03` §6).
- **Acting on uncertainty is the game.** A rumour says a great expert is roaming two counties away. If it is true, the player must act accordingly. If they know who it is and are on very good terms with that expert's faction, it is an opportunity: send gifts, invite them for wine, strengthen the bond. If the expert is unknown, reaching out is more likely to end in death or something bad.
- **The beginning is small.** Training, working, keeping the household. The great events of the world happen far away and arrive as rumours and signs, if at all.
- **The full truth is for the developer.** The complete chronicle, every council's "why" and the true laws belong to the developer's dashboard and the experiment scripts. The player sees the part of the chronicle their own people witnessed or heard of.
- **Even inside one's own house.** The player hears of plots only through what spies and devoted members report.

## 3. The method: conditions, not scripts

This is the Dwarf Fortress method. Build a small number of deep systems (people, beliefs, power, resources, the map), couple them, set the conditions and let history happen. Authored content is data: names, items, event templates and law templates. It is never plot. What power is, and what the world's hidden truths are, a project brings as a ruleset (`docs/17`).

## 4. Checklist for every design or code change

1. **Mechanism or special case?** A rule that names a kind of person, faction or place ("the old do…", "zealous orders do…", "the hermit will…") is a script. Replace it with a general rule, plus the conditions that make that behaviour likely.
2. **Does behaviour come from individuals?** Faction choices go through their members: the leader, the council, influence, personalities and goals. Swapping the people must be able to change the outcome.
3. **Does it act on beliefs, not on the truth?** Only the world itself (and the developer dashboard) uses the true laws.
4. **Can the player do it, and can an NPC do it?** The same actions are open to both, under the same rules and costs.
5. **Is it deterministic?** Integer math, the seeded counter-based RNG (`tools/rng.mjs`), stable order.
6. **Is the AI deciding anything?** It must not. The AI voices what the simulation decided (dialogue, and a few cases to be decided later).
7. **Is every number in `data/tuning`?** Each needs a label, a range and a status.
8. **Can we see what emerges?** Write an experiment or a world-run, then read its output as a chronicle. Do not assume.
9. **Would the player know this, and from what evidence?** If nobody in the player's reach could have seen or heard it, the player does not learn it (§2).

## 5. What emergence can and cannot give us

**It can give us:**
- stories nobody wrote;
- factions that rise and fall for reasons the player can dig up;
- NPCs who surprise the developer;
- player plans that collide with NPC plans;
- a new world every seed.

**It needs:**
- **Coupling.** A few deep systems that feed each other matter more than many shallow ones.
- **Legibility through evidence.** Emergence the player cannot see is wasted, but the player sees it as a witness, not an oracle (§2): rumours and signs, the map of what their people know, what their own council argued, and the AI voice of the people they meet. The developer sees everything.
- **Tuning against dull or broken equilibria.** Watch for everyone dying, nothing happening, or one faction eating the world. World-runs measure this, and the balance dashboard fixes it.
- **Content as data.** Names, items, event templates and law templates.
- **Level of detail,** so a phone can carry it.

**It cannot give us:**
- guaranteed drama;
- authored story arcs;
- a novel's pacing.

Some runs will be quiet, and some deaths will be pointless. That is the price, and it is also why a good run feels earned.

## 6. Fixed constraints

- **Map-Generator** is never modified from this repository. It is consumed as a pinned SDK (`02` §10).
- **Stack:** TypeScript + Capacitor, on mobile, map-first with management screens.
- **Hidden mode only.** The true laws are never revealed to the player.

## 7. Decisions and open questions for the owner

- The goal, the method and the checklist above are kept as they were. Say if a new project should loosen any of them (for example, a project with no hidden laws, or one where the player is special).
