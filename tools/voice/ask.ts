// V4 demonstration script: run a world and ask one person about a structured topic,
// printing their belief-only frame, deterministic decision (told / kept / bent / stance),
// and spoken line. Uses the offline template voice by default; pass `--model` (with an
// API key configured in `.env` or environment) to use the language-model voice.
//
//   npm run voice:ask -- "Crimson Winter" 100 0 1 self
//   npm run voice:ask -- "Crimson Winter" 100 0 1 faction:0
//   npm run voice:ask -- "Crimson Winter" 100 0 1 person:5
//   npm run voice:ask -- "Crimson Winter" 100 0 1 place:0
//   npm run voice:ask -- "Crimson Winter" 100 0 1 laws
//   npm run voice:ask -- "Crimson Winter" 100 0 1 news [--model]

import { createWorld } from '../../src/sim/world.ts';
import { runYears } from '../../src/sim/step.ts';
import { DEFAULT_SIM_TUNING as T } from '../../src/sim/tuning.ts';
import { alive } from '../../src/sim/people.ts';
import { createVoiceSession, decideSpeech, frameFor, speak } from '../../src/voice/index.ts';
import type { Topic } from '../../src/voice/index.ts';

function parseTopic(raw: string, speakerFaction: number, speakerCounty: number, askerId: number): Topic {
  const [kind, idStr] = raw.split(':');
  const parsed = idStr !== undefined ? Number(idStr) : NaN;
  switch (kind) {
    case 'self':
      return { kind: 'self' };
    case 'person':
      return { kind: 'person', personId: Number.isFinite(parsed) ? parsed : askerId };
    case 'faction':
      return { kind: 'faction', factionId: Number.isFinite(parsed) ? parsed : Math.max(0, speakerFaction) };
    case 'place':
      return { kind: 'place', countyId: Number.isFinite(parsed) ? parsed : Math.max(0, speakerCounty) };
    case 'laws':
      return { kind: 'laws' };
    case 'news':
      return { kind: 'news' };
    default:
      return { kind: 'self' };
  }
}

const rawArgs = process.argv.slice(2);
const useModel = rawArgs.includes('--model');
const pos = rawArgs.filter((a) => !a.startsWith('--'));

const seed = pos[0] ?? 'Crimson Winter';
const years = Number(pos[1] ?? 100);
const speakerArg = pos[2] !== undefined ? Number(pos[2]) : NaN;
const askerArg = pos[3] !== undefined ? Number(pos[3]) : NaN;
const topicArg = pos[4] ?? 'self';

const w = createWorld(seed);
runYears(w, years);

const living = w.living.filter(alive);
const speaker = Number.isFinite(speakerArg) && speakerArg >= 0 && speakerArg < w.people.length ? w.people[speakerArg] : living[0];
const asker =
  Number.isFinite(askerArg) && askerArg >= 0 && askerArg < w.people.length
    ? w.people[askerArg]
    : living.find((p) => p.id !== speaker.id && p.faction !== speaker.faction) ?? living[1] ?? speaker;

const topic = parseTopic(topicArg, speaker.faction, speaker.county, asker.id);
const frame = frameFor(w, T, speaker, asker, topic);
const decision = decideSpeech(w, T, frame);
const session = createVoiceSession(T);
const reply = await speak(frame, decision, { mode: useModel ? 'model' : 'template', session }, T);

console.log(`### Voice ask: "${seed}", year ${w.year}\n`);
console.log(`- **Speaker:** #${frame.speaker.id} ${frame.speaker.name} (${frame.speaker.admittedRankName}, ${frame.speaker.house}${frame.speaker.hidingStrength ? ', hiding strength' : ''})`);
console.log(`- **Asker (as seen by speaker):** #${frame.asker.id} ${frame.asker.name} (${frame.asker.impression.summary}; opinion ${frame.asker.opinion}, effective ${decision.effectiveOpinion})`);
console.log(`- **Topic:** \`${JSON.stringify(topic)}\``);
console.log(`- **Stance:** **${decision.stance}** (told ${decision.toldCount}, kept back ${decision.keptCount}, bent ${decision.bentCount})\n`);

console.log('| Fact | Source | Sure | Sensitive | Decision | Claim |');
console.log('|---|---|---:|---|---|---|');
for (let i = 0; i < frame.facts.length; i++) {
  const f = frame.facts[i];
  const d = decision.items[i];
  const claim = d.disposition === 'keep' ? '*(kept back)*' : d.text.replace(/\|/g, '/');
  console.log(`| ${f.id} | ${f.source} | ${f.certainty}% | ${f.sensitive ? 'yes' : 'no'} | **${d.disposition}** | ${claim} |`);
}

console.log(`\n**Spoken (${reply.source}${reply.provider ? ` / ${reply.provider}` : ''}${reply.fallbackReason ? `, fallback: ${reply.fallbackReason}` : ''}):**`);
console.log(`> **${reply.speaker}** (*${reply.tone}*): "${reply.line}"`);
