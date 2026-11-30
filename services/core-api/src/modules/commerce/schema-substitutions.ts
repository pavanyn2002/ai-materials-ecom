// A buyer's approved substitutions of BOQ rows' products (docs/design/grounded-assistance.md §4;
// plan TD-20): who replaced which product with which, the differences as the server worked
// them out at approval, those the buyer acknowledged, and the AI note shown when one was (A9).
// Append-only (the code only inserts); a row goes with its BOQ. It holds a person's id and
// nothing they wrote.
import { sql } from 'drizzle-orm';
import { check, index, integer, jsonb, pgTable, text, timestamp } from 'drizzle-orm/pg-core';
import { commerceBoqImports } from './schema-boqs';
import type { Difference } from './substitution-rules';

export const commerceBoqSubstitutions = pgTable(
  'commerce_boq_substitutions',
  {
    id: text('id').primaryKey(),
    boqId: text('boq_id')
      .notNull()
      .references(() => commerceBoqImports.id, { onDelete: 'cascade' }),
    rowNo: integer('row_no').notNull(),
    fromVariantId: text('from_variant_id').notNull(),
    toVariantId: text('to_variant_id').notNull(),
    /** The place and quantity the two offers were judged at. */
    city: text('city').notNull(),
    pincode: text('pincode'),
    quantity: integer('quantity').notNull(),
    differences: jsonb('differences').$type<Difference[]>().notNull(),
    acknowledged: text('acknowledged')
      .array()
      .notNull()
      .default(sql`'{}'`),
    /** The row's specification approval then in force (TD-10), when there was one. */
    specApprovalId: text('spec_approval_id'),
    aiCallId: text('ai_call_id'),
    aiModel: text('ai_model'),
    aiPromptVersion: text('ai_prompt_version'),
    approvedBy: text('approved_by').notNull(),
    approvedAt: timestamp('approved_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    index('commerce_boq_substitutions_row_idx').on(t.boqId, t.rowNo, t.approvedAt),
    check(
      'commerce_boq_substitutions_ck',
      sql`${t.rowNo} between 1 and 1000 and ${t.quantity} between 1 and 10000000 and ${t.fromVariantId} <> ${t.toVariantId} and jsonb_typeof(${t.differences}) = 'array' and (${t.aiCallId} is null) = (${t.aiModel} is null) and (${t.aiCallId} is null) = (${t.aiPromptVersion} is null)`,
    ),
  ],
);

export type BoqSubstitution = typeof commerceBoqSubstitutions.$inferSelect;
