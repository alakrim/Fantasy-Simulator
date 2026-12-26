// The line bank: how full it is, and drafting more lines with the language
// model (docs/19). Drafting is for authors, before play: the model writes
// candidate lines, the checker refuses any that break the rules, and the
// survivors go to data/content/lines.drafts.json for a person to read. Only
// `adopt` moves them into the bank. Nothing here runs during play.
//
// Usage:
//   node tools/lines.ts                       how full the bank is (the default)
//   node tools/lines.ts draft <topic> <kind> [count] [--when '{"ours":true}'] [--dry]
//   node tools/lines.ts adopt                 move drafts that still pass into the bank

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { checkBank, lines, type Bank, type Line, type Topic } from '../src/text/lines.ts';
import { ask, type AskOptions } from '../src/ai/client.ts';
import chronicle from '../data/content/chronicle.json' with { type: 'json' };

const BANK = new URL('../data/content/lines.json', import.meta.url);
const DRAFTS = new URL('../data/content/lines.drafts.json', import.meta.url);

/** The prompt for `count` new lines of `topic`, for `kind`, under the facts in `when`. */
export function draftPrompt(bank: Bank, topicName: string, kind: string, when: Record<string, unknown>, count: number): AskOptions['messages'] {
  const topic = bank.topics[topicName];
  if (!topic) throw new Error(`no topic "${topicName}" (topics: ${Object.keys(bank.topics).join(', ')})`);
  // What the kind means, from the chronicle's plain record, with its own slots put in words.
  const meaning = (chronicle.templates as Record<string, string>)[kind]
    ?.replace(/\{pf?\d\}/g, 'someone')
    .replace(/\{f\d\}/g, 'a house')
    .replace(/\{c\}/g, 'a place')
    .replace(/\{[xy]\}/g, '…');
  const have = topic.lines.filter((l) => l.when?.kind === kind || (!l.when?.kind && kind === '')).map((l) => `- ${l.text}`);
  const system = [
    'You write short lines for a world simulation. A program fills in the slots and picks a line by the facts it needs.',
    'Rules, which a checker enforces and which refuse your line if broken:',
    '- Use only these slots, in braces: ' + Object.entries(topic.slots).map(([k, v]) => `{${k}} (${v})`).join('; ') + '.',
    '- No names of people, places, houses, gods or things: every name comes from a slot. No capitalised word inside a sentence.',
    '- No digits and no numbers in words that the facts do not hold.',
    '- No setting, lore, magic, history or cosmology that the facts do not state. Say only what the line\'s facts make true.',
    '- Plain words, short sentences, under 200 characters. Vary the wording; you may offer choices as [one|another].',
    '- Lines of the topic "news.what" are clauses without a final full stop, starting in lower case unless with a slot.',
    'Answer with one JSON object: {"lines": ["...", "..."]}.',
  ].join('\n');
  const user = [
    `Topic: ${topicName}.`,
    kind ? `What happened (kind "${kind}"): ${meaning ?? kind}` : '',
    `These facts hold for every line you write: ${JSON.stringify({ kind, ...when })}.`,
    Object.keys(when).length ? 'Use them: the line should only make sense when they hold.' : '',
    have.length ? `Lines the bank already has (do not repeat them):\n${have.join('\n')}` : '',
    `Write ${count} new lines.`,
  ]
    .filter(Boolean)
    .join('\n\n');
  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z{} ]/g, '').replace(/\s+/g, ' ').trim();

/** Check model-written candidates the way the bank is checked; keep only new lines that pass. */
export function screen(bank: Bank, topicName: string, kind: string, when: Record<string, unknown>, texts: unknown[], idBase: string): { kept: Line[]; refused: { text: string; why: string }[] } {
  const topic = bank.topics[topicName];
  const known = new Set(topic.lines.map((l) => norm(l.text)));
  const kept: Line[] = [];
  const refused: { text: string; why: string }[] = [];
  texts.forEach((raw, i) => {
    const text = typeof raw === 'string' ? raw.trim() : '';
    const line: Line = { id: `${idBase}/${i + 1}`, when: { ...(kind ? { kind } : {}), ...(when as Line['when']) }, text };
    if (!text) return refused.push({ text: String(raw), why: 'not a line' });
    if (known.has(norm(text))) return refused.push({ text, why: 'already in the bank' });
    const probe: Bank = { topics: { [topicName]: { ...topic, lines: [line] } as Topic } };
    const problems = checkBank(probe);
    if (problems.length) return refused.push({ text, why: problems.map((p) => p.problem).join('; ') });
    known.add(norm(text));
    kept.push(line);
  });
  return { kept, refused };
}

function readDrafts(): Bank {
  return existsSync(DRAFTS) ? (JSON.parse(readFileSync(DRAFTS, 'utf8')) as Bank) : { status: 'draft', note: 'Lines drafted by the language model, waiting to be read. `node tools/lines.ts adopt` moves them into lines.json.', topics: {} };
}

function report(bank: Bank): void {
  console.log('# The line bank\n');
  const problems = checkBank(bank);
  console.log(`Problems found by checkBank: ${problems.length}${problems.length ? '\n\n' + problems.map((p) => `- ${p.topic} ${p.line}: ${p.problem}`).join('\n') : ''}\n`);
  for (const [name, topic] of Object.entries(bank.topics)) {
    const byKind = new Map<string, Line[]>();
    for (const l of topic.lines) {
      const k = String(l.when?.kind ?? '(any)');
      byKind.set(k, [...(byKind.get(k) ?? []), l]);
    }
    const rows = [...byKind.entries()].sort((a, b) => a[1].length - b[1].length || a[0].localeCompare(b[0]));
    console.log(`## ${name}: ${topic.lines.length} lines\n`);
    console.log('| Kind | Lines | With facts beyond the kind |');
    console.log('|---|---|---|');
    for (const [k, ls] of rows.slice(0, 15)) console.log(`| ${k} | ${ls.length} | ${ls.filter((l) => Object.keys(l.when ?? {}).some((f) => f !== 'kind')).length} |`);
    if (rows.length > 15) console.log(`| (${rows.length - 15} more kinds, fuller) | | |`);
    console.log('');
  }
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const flag = (name: string) => {
    const i = argv.indexOf(name);
    return i >= 0 ? argv[i + 1] : undefined;
  };
  const pos = argv.filter((a, i) => !a.startsWith('--') && !(i > 0 && argv[i - 1] === '--when'));
  const cmd = pos[0] ?? 'report';
  const bank = JSON.parse(readFileSync(BANK, 'utf8')) as Bank;
  if (cmd === 'report') return report(bank);
  if (cmd === 'draft') {
    const [topicName = 'news.what', kind = '', countArg = '12'] = pos.slice(1);
    const when = JSON.parse(flag('--when') ?? '{}') as Record<string, unknown>;
    const count = Math.max(1, Math.min(40, Number(countArg)));
    const messages = draftPrompt(bank, topicName, kind, when, count);
    if (argv.includes('--dry')) {
      for (const m of messages) console.log(`--- ${m.role}\n${m.content}\n`);
      return;
    }
    const r = await ask({ messages, json: true, temperaturePercent: 90 });
    const texts = ((r.json as { lines?: unknown[] })?.lines ?? []) as unknown[];
    const tag = `${kind || 'any'}${Object.keys(when).length ? '.' + Object.entries(when).map(([k, v]) => `${k}-${v}`).join('.') : ''}`;
    const { kept, refused } = screen(bank, topicName, kind, when, texts, `draft/${tag}/${Date.now().toString(36)}`);
    const drafts = readDrafts();
    const dt = (drafts.topics[topicName] ??= { ...bank.topics[topicName], lines: [] });
    dt.lines.push(...kept);
    writeFileSync(DRAFTS, JSON.stringify(drafts, null, 1) + '\n');
    console.log(`Kept ${kept.length} of ${texts.length} (${r.provider}, ${(r.ms / 1000).toFixed(1)} s), written to data/content/lines.drafts.json.`);
    for (const k of kept) console.log(`  + ${k.text}`);
    for (const x of refused) console.log(`  - ${x.text}  (${x.why})`);
    return;
  }
  if (cmd === 'adopt') {
    const drafts = readDrafts();
    let n = 0;
    for (const [name, topic] of Object.entries(drafts.topics)) {
      const target = bank.topics[name];
      if (!target) continue;
      for (const l of topic.lines) {
        const { kept } = screen(bank, name, String(l.when?.kind ?? ''), Object.fromEntries(Object.entries(l.when ?? {}).filter(([k]) => k !== 'kind')), [l.text], l.id.replace(/^draft\//, '').replace(/\/\d+$/, ''));
        if (kept.length) {
          kept[0].id = l.id.replace(/^draft\//, 'drafted/');
          target.lines.push(kept[0]);
          n++;
        }
      }
    }
    if (checkBank(bank).length) throw new Error('the bank would not pass its check; nothing adopted');
    writeFileSync(BANK, JSON.stringify(bank, null, 1) + '\n');
    writeFileSync(DRAFTS, JSON.stringify({ ...drafts, topics: {} }, null, 1) + '\n');
    console.log(`Adopted ${n} lines into data/content/lines.json.`);
    return;
  }
  throw new Error(`unknown command "${cmd}" (report, draft, adopt)`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  main().catch((e: Error) => {
    console.error(e.message);
    process.exit(1);
  });
}

// The bank this process uses, for tests.
export { lines };
