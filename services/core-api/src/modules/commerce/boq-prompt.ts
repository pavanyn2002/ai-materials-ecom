// The BOQ import's AI assist (docs/design/boq.md §5.5): for rows the rules could not settle, the
// model picks one of the candidates offered or none. It is given only the rows' item words, sizes
// and units and the candidates' titles (B3). Candidates are keyed `c1`… per row: the gateway
// redacts platform ids, so the model never sees a variant id.
import { definePrompt } from '@platform/ai';
import { z } from 'zod';
import { BOQ_ROWS_CEILING, type AiRow } from './boq-rules';

export interface BoqForAi {
  rows: AiRow[];
}

const rowText = (row: AiRow) =>
  [
    `Row ${row.rowNo}: ${row.item}${row.size ? `; size ${row.size}` : ''}${row.unit ? `; unit ${row.unit}` : ''}`,
    ...row.candidates.map(
      (c) => `  ${c.key}: ${c.title} by ${c.brand}${c.size ? `, ${c.size}` : ''}`,
    ),
  ].join('\n');

export const BOQ_MATCH_PROMPT = definePrompt({
  purpose: 'boq_match',
  version: '2026-10-21.1',
  description: 'BOQ upload: the catalogue product for rows the rules could not match',
  effort: 'low',
  maxTokens: 4_000,
  defaultDailyQuota: 200,
  system: [
    'You match the rows of a bill of quantities for a home-improvement job to products of a building-materials catalogue.',
    'Each row lists the products it may be, each with a key such as c1. For every row, answer the key of the product the row asks for, or null when none of them is clearly it.',
    'Choose only among the keys listed under that row. Prefer null to a guess: a wrong product costs the buyer more than an unmatched row.',
  ].join('\n'),
  render: (input: BoqForAi) => [
    { kind: 'text', label: 'rows', text: input.rows.map(rowText).join('\n') || '(none)' },
  ],
  output: z.object({
    rows: z
      .array(
        z.object({
          rowNo: z.number().int().min(1).max(BOQ_ROWS_CEILING),
          candidate: z.string().max(8).nullable(),
        }),
      )
      .max(BOQ_ROWS_CEILING),
  }),
  // Deterministic: each row's first candidate, or null when it has none.
  mock: (input) => ({
    rows: input.rows.map((r) => ({ rowNo: r.rowNo, candidate: r.candidates[0]?.key ?? null })),
  }),
  sample: {
    rows: [
      {
        rowNo: 4,
        item: 'Vitrified floor tile, glossy, beige',
        size: '600x600mm',
        unit: 'sqft',
        candidates: [
          {
            key: 'c1',
            title: 'Glossy vitrified floor tile, Beige',
            brand: 'Kajaria',
            size: '600x600 mm',
          },
          {
            key: 'c2',
            title: 'Matt vitrified floor tile, Ivory',
            brand: 'Somany',
            size: '600x600 mm',
          },
        ],
      },
      {
        rowNo: 9,
        item: 'Interior emulsion, off-white, 2 coats',
        size: '20 L',
        unit: 'ltr',
        candidates: [
          { key: 'c1', title: 'Royale interior emulsion', brand: 'Asian Paints', size: '20 l' },
          { key: 'c2', title: 'Tractor interior emulsion', brand: 'Asian Paints', size: '20 l' },
        ],
      },
    ],
  },
});
