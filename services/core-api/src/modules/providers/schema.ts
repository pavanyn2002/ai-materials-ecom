// Provider instances' test connections (docs/design/adaptability.md §8): one row per test, the
// result only (ok, or a reason from a fixed list), never a secret, a setting or a provider's
// answer. A two-person activation needs a passed test of that revision within 24 hours.
import type { TestFailure } from '@platform/kernel/providers';
import { sql } from 'drizzle-orm';
import { boolean, check, index, integer, pgTable, text, timestamp } from 'drizzle-orm/pg-core';
import { configItems } from '../customise';

const ts = (name: string) => timestamp(name, { withTimezone: true });

export const providerTests = pgTable(
  'provider_tests',
  {
    id: text('id').primaryKey(),
    /** The `provider_instance` revision tested. */
    itemId: text('item_id')
      .notNull()
      .references(() => configItems.id),
    key: text('key').notNull(),
    revision: integer('revision').notNull(),
    adapter: text('adapter').notNull(),
    ok: boolean('ok').notNull(),
    /** Why not, from TEST_FAILURES; null when it passed. */
    reason: text('reason').$type<TestFailure>(),
    testedBy: text('tested_by').notNull(),
    testedAt: ts('tested_at').notNull(),
  },
  (t) => [
    index('provider_tests_item_idx').on(t.itemId, t.testedAt),
    check(
      'provider_tests_ck',
      sql`${t.ok} = (${t.reason} is null)
        and (${t.reason} is null or ${t.reason} ~ '^[a-z_]{1,40}$')
        and ${t.revision} >= 1`,
    ),
  ],
);

export type ProviderTest = typeof providerTests.$inferSelect;
