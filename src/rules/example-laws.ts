// Two example hidden laws, and the default ruleset with them: for the tests and the laws demo
// (tools/laws.ts), and as a pattern for a project's own (docs/17 §4). They are placeholders with
// no meaning in any world: nothing in the core reads them, and no world draws them unless it is
// made under EXAMPLE_RULESET.
//
// A law is a question with a true answer the seed picks, a wrong answer people may grow up on,
// and a rank from which people notice it at work. A project's ruleset would read the truth to
// decide what happens (`lawIn(w.laws, id).truth`) and people's beliefs to decide what they do
// (`believedAnswer(p, id)`, src/sim/knowledge.ts).

import type { Ruleset } from '../sim/rules.ts';
import type { LawTemplate } from '../sim/laws.ts';
import { SKILL } from './skill.ts';

export const EXAMPLE_LAWS: readonly LawTemplate[] = [
  {
    id: 'example.season',
    core: true,
    question: 'When training goes best',
    answers: ['spring', 'summer', 'autumn', 'winter'],
    window: 0,
    observedFrom: 1,
    roll: (c) => ({ truth: c.below(4) }),
    folk: () => 0, // everyone is taught spring, right or wrong
    describe: (law) => `example.season: training goes best in ${['spring', 'summer', 'autumn', 'winter'][law.truth]} (folk say spring)`,
  },
  {
    id: 'example.line',
    core: false,
    question: 'Which parent a gift comes from',
    answers: ['father', 'mother', 'either'],
    observedFrom: 0,
    roll: (c) => ({ truth: c.below(3), params: { strength: c.range(1, 3) } }),
  },
];

/** The default skill ruleset with the example laws: worlds made under it draw them. */
export const EXAMPLE_RULESET: Ruleset = { ...SKILL, id: 'skill+example-laws', laws: EXAMPLE_LAWS };
