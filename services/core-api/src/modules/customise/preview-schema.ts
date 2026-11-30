// Previews (docs/design/adaptability.md §10.2, A6; R3-37): what a set of drafts would change, as it
// was computed when asked. Never changed or deleted (migration 0147's trigger): an activation names
// the preview it was made after. No personal data (A7): samples hold ids, places and amounts.
import { sql } from 'drizzle-orm';
import { check, customType, index, pgTable, text, timestamp } from 'drizzle-orm/pg-core';
import type { PreviewDraft, PreviewEffect } from './preview-rules';

/** jsonb as the driver parses it (see schema.ts). */
const jsonValue = <T>() =>
  customType<{ data: T; driverData: unknown }>({
    dataType: () => 'jsonb',
    toDriver: (value) => JSON.stringify(value),
  });

export const configPreviews = pgTable(
  'config_previews',
  {
    id: text('id').primaryKey(),
    /** The drafts previewed together, as they were. */
    drafts: jsonValue<PreviewDraft[]>()('drafts').notNull(),
    /** Each draft's key (`setting:cfv_…`, `item:cfi_…`, `pricing_rule:…`): what A6 looks up. */
    draftKeys: text('draft_keys').array().notNull(),
    effects: jsonValue<PreviewEffect[]>()('effects').notNull(),
    requestedBy: text('requested_by').notNull(),
    requestedAt: timestamp('requested_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    index('config_previews_draft_keys_idx').using('gin', t.draftKeys),
    index('config_previews_requested_idx').on(t.requestedAt),
    check(
      'config_previews_ck',
      sql`jsonb_typeof(${t.drafts}) = 'array'
        and jsonb_typeof(${t.effects}) = 'array'
        and cardinality(${t.draftKeys}) between 1 and 20
        and octet_length(${t.drafts}::text) <= 65536
        and octet_length(${t.effects}::text) <= 4194304
        and char_length(${t.requestedBy}) between 1 and 64`,
    ),
  ],
);

export type ConfigPreview = typeof configPreviews.$inferSelect;
