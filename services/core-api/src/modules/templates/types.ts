// Template type registry (PRD §10). Every type is stored and versioned; `message` renders per
// channel (R0) and the document types render through ./documents (R1-20, templates.md).
import { MessageContent } from '@platform/contracts';
import { z } from 'zod';
import { documentContent } from './documents';

export { MessageContent };

export const TEMPLATE_TYPES = [
  'message',
  'quote',
  'contract',
  'checklist',
  'plan',
  'macro',
  'catalogue_upload',
  'boq',
  'board',
  'view',
] as const;
export type TemplateType = (typeof TEMPLATE_TYPES)[number];

/** A BOQ import's rows at most (boq.md B1, commerce's `MAX_BOQ_ROWS`). */
const MAX_BOQ_TEMPLATE_ROWS = 200;

/** A room-wise bill of quantities (boq.md §2): what a BOQ import starts from. */
export const BoqContent = z.object({
  rooms: z
    .array(
      z.object({
        room: z.string().trim().min(1).max(60),
        rows: z
          .array(
            z.object({
              item: z.string().trim().min(1).max(300),
              size: z.string().trim().max(60).optional(),
              quantity: z.string().regex(/^\d{1,9}(\.\d{1,4})?$/, 'a decimal quantity'),
              unit: z.string().trim().min(1).max(30),
            }),
          )
          .min(1)
          .max(MAX_BOQ_TEMPLATE_ROWS),
      }),
    )
    .min(1)
    .max(20)
    .refine(
      (rooms) => rooms.reduce((n, room) => n + room.rows.length, 0) <= MAX_BOQ_TEMPLATE_ROWS,
      `A BOQ has at most ${MAX_BOQ_TEMPLATE_ROWS} rows across its rooms.`,
    ),
});

/**
 * A room's board (client-boards.md Q4, C6): what a designer's board starts from; products by slug,
 * a variant, quantity and spec optional. Boards' `MAX_ITEMS`, `MAX_QUANTITY` and `MAX_SPEC`.
 */
export const BoardContent = z.object({
  room: z.string().trim().min(1).max(60),
  items: z
    .array(
      z.object({
        productSlug: z.string().min(2).max(120),
        sku: z.string().min(1).max(64).optional(),
        quantity: z.number().int().min(1).max(100_000).optional(),
        spec: z.string().trim().min(1).max(300).optional(),
      }),
    )
    .min(1)
    .max(60),
});

export const CONTENT_SCHEMAS: Record<TemplateType, z.ZodType<Record<string, unknown>>> = {
  message: MessageContent,
  quote: documentContent('quote'),
  contract: documentContent('contract'),
  checklist: documentContent('checklist'),
  plan: documentContent('plan'),
  macro: documentContent('macro'),
  catalogue_upload: documentContent('catalogue_upload'),
  boq: BoqContent,
  board: BoardContent,
  view: documentContent('view'),
};
