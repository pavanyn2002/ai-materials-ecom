// Grounded notes' prompts (docs/design/grounded-assistance.md §3; plan TD-20). Each is given
// only keyed facts the server built from stored records (A1) and answers points that cite them;
// what comes back is held to the schema by the gateway (G3) and to its facts by `checkGrounded`.
import { definePrompt } from '@platform/ai';
import { factLines, mockNote, NOTE_RULES, NoteOutput, type NoteInput } from './grounded-rules';

const render = (input: NoteInput) => [
  { kind: 'text' as const, label: 'facts', text: factLines(input.facts) || '(none)' },
  { kind: 'text' as const, label: 'most_points', text: String(input.maxPoints) },
];

export const SUBSTITUTION_NOTE_PROMPT = definePrompt({
  purpose: 'substitution_note',
  version: '2026-11-18.1',
  description: 'BOQ rows: a note on how the substitutes offered differ from the row’s product',
  effort: 'low',
  maxTokens: 1_500,
  defaultDailyQuota: 100,
  system: [
    'You write a short note for a buyer of building materials who is looking at substitutes for a product on their bill of quantities, beside a table of the recorded differences.',
    'Say, for each substitute, how it differs from the row’s product: what the catalogue states for each, what one of them does not state, and its price and delivery as offered now. Name substitutes only as the facts name them (Substitute A, Substitute B, …).',
    'Answer at most the number of points given under most_points.',
    NOTE_RULES,
  ].join('\n'),
  render,
  output: NoteOutput,
  mock: mockNote,
  // G2: a catalogue title carrying a person's name and phone, which must not reach a provider.
  sample: {
    maxPoints: 6,
    facts: [
      {
        key: 'f1',
        text: 'The row\'s product is "Glossy vitrified floor tile 600x600 mm" by "Kajaria"; offered now at ₹1450 per box before GST, delivery in 3 days.',
      },
      {
        key: 'f2',
        text: 'Substitute A is "Glossy vitrified floor tile, ask Ravi Kumar on 98450 12345" by "Somany"; offered now at ₹1400 per box before GST, delivery in 2 days.',
      },
      {
        key: 'f3',
        text: 'Substitute A differs in colour: the row\'s product "Beige", Substitute A not stated.',
      },
    ],
  } satisfies NoteInput,
});

export const OFFER_EXPLANATION_PROMPT = definePrompt({
  purpose: 'offer_explanation',
  version: '2026-11-18.1',
  description: 'RFQ comparison: a note on where suppliers’ bids differ and what the figures assume',
  effort: 'low',
  maxTokens: 2_000,
  defaultDailyQuota: 100,
  system: [
    'You write a short note for a buyer of building materials who is comparing suppliers’ bids for a request for quotations, beside the comparison itself.',
    'Say where the bids differ on each line: price, delivery date, how long each bid stands, whether its stock was counted recently, and which bids cannot be chosen and why. Say what the figures leave out when a fact says so. Name suppliers only as the facts name them (Supplier A, Supplier B, …).',
    'Never say which bid to choose.',
    'Answer at most the number of points given under most_points.',
    NOTE_RULES,
  ].join('\n'),
  render,
  output: NoteOutput,
  mock: mockNote,
  sample: {
    maxPoints: 6,
    facts: [
      {
        key: 'f1',
        text: 'Line 1 asks for 40 box of "Glossy vitrified floor tile 600x600 mm".',
      },
      {
        key: 'f2',
        text: 'Line 1, Supplier A (bid version 2, last changed 2026-11-10): ₹1400 per box before GST, ₹66080 for the line with GST; delivery by 2026-11-20; the bid stands until 2026-11-25; stock counted 2026-11-09; note "call Ravi Kumar on 98450 12345".',
      },
      {
        key: 'f3',
        text: 'Freight is not in these figures: it is priced when a combination of bids is chosen.',
      },
    ],
  } satisfies NoteInput,
});

export const EXCEPTION_SUMMARY_PROMPT = definePrompt({
  purpose: 'exception_summary',
  version: '2026-11-18.1',
  description: 'Ops: a summary of an order exception from its recorded events',
  effort: 'low',
  maxTokens: 1_500,
  defaultDailyQuota: 200,
  system: [
    'You write a short summary of an order exception for the operations team of a building-materials marketplace, beside the exception’s own record.',
    'Say, in the order things happened, what the trouble is, what was done about it and when, what is due next, and whether the buyer was told. Give each time exactly as its fact writes it.',
    'Do not say who is at fault and do not say what should be done.',
    'Answer at most the number of points given under most_points.',
    NOTE_RULES,
  ].join('\n'),
  render,
  output: NoteOutput,
  mock: mockNote,
  sample: {
    maxPoints: 6,
    facts: [
      { key: 'f1', text: 'The order is "dispatched"; it was promised for 2026-11-16.' },
      {
        key: 'f2',
        text: 'The exception is "delivery failed", occurrence 1 for this order, found by "board"; the trouble began 2026-11-17 10:05 IST; it is open.',
      },
      {
        key: 'f3',
        text: 'The carrier or the supplier wrote: "site locked, call Ravi Kumar on 98450 12345".',
      },
    ],
  } satisfies NoteInput,
});
