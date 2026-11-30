// Lines people confirmed into their carts from voice drafts (docs/design/voice-support.md §4;
// plan TD-25): who confirmed which product and quantity, what the draft had heard, what they
// had to tick as checked, and the AI call the draft came from (V14). Append-only (the code only
// inserts; the sweep deletes the old). It holds a person's id and nothing they said: no
// transcript, no words. Migration 0197.
import { sql } from 'drizzle-orm';
import { check, index, integer, pgTable, text, timestamp } from 'drizzle-orm/pg-core';
import type { VoiceCheck, VoiceLanguage, VoiceSource, VoiceUnit } from './voice-rules';

export const commerceVoiceConfirmations = pgTable(
  'commerce_voice_confirmations',
  {
    id: text('id').primaryKey(),
    customerId: text('customer_id').notNull(),
    /** The business they were acting for (the session's active organisation), when there was one. */
    buyerOrgId: text('buyer_org_id'),
    source: text('source').$type<VoiceSource>().notNull(),
    language: text('language').$type<VoiceLanguage>().notNull(),
    variantId: text('variant_id').notNull(),
    /** The cart line the confirmation set. */
    cartLineId: text('cart_line_id').notNull(),
    /** What the draft heard; null when it heard no quantity. */
    heardQuantity: integer('heard_quantity'),
    /** What the person confirmed. */
    quantity: integer('quantity').notNull(),
    heardUnit: text('heard_unit').$type<VoiceUnit>(),
    /** The unit of the offer the line took. */
    sellingUnit: text('selling_unit'),
    /** V6: what had to be ticked as checked. */
    checks: text('checks')
      .array()
      .$type<VoiceCheck[]>()
      .notNull()
      .default(sql`'{}'`),
    aiCallId: text('ai_call_id').notNull(),
    aiModel: text('ai_model').notNull(),
    aiPromptVersion: text('ai_prompt_version').notNull(),
    confirmedAt: timestamp('confirmed_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    index('commerce_voice_confirmations_customer_idx').on(t.customerId, t.confirmedAt),
    index('commerce_voice_confirmations_at_idx').on(t.confirmedAt),
    check(
      'commerce_voice_confirmations_ck',
      sql`${t.source} in ('audio', 'typed') and ${t.quantity} between 1 and 10000000 and (${t.heardQuantity} is null or ${t.heardQuantity} between 1 and 10000000)`,
    ),
  ],
);

export type VoiceConfirmation = typeof commerceVoiceConfirmations.$inferSelect;
