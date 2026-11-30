// The city registry (docs/design/cities.md §2): one row per city, never deleted, since staff scopes,
// pages and the work done there name it. Its launch status follows CITY_MACHINE (§3).
import { sql } from 'drizzle-orm';
import { check, integer, pgTable, text, timestamp, uniqueIndex } from 'drizzle-orm/pg-core';
import type { CityStatus } from './rules';

const ts = (name: string) => timestamp(name, { withTimezone: true });

export const cities = pgTable(
  // Not `cities`: other modules' code says "cities" (module-boundaries.test.ts).
  'city_registry',
  {
    /** The page at `/<slug>` and the key of staff scopes; fixed once made. */
    slug: text('slug').primaryKey(),
    /** As addresses spell it ("Bengaluru"); places without a PIN prefix match fall back to it. */
    name: text('name').notNull(),
    /** Two-digit GST state code: decides the platform's registration there (C5). */
    stateCode: text('state_code').notNull(),
    status: text('status').$type<CityStatus>().notNull(),
    /** The service area (C3): PIN prefixes, none shared with another city. */
    pincodePrefixes: text('pincode_prefixes')
      .array()
      .notNull()
      .default(sql`'{}'`),
    /** Other spellings addresses use ("Bangalore"), matched like the name (M2). */
    aliases: text('aliases')
      .array()
      .notNull()
      .default(sql`'{}'`),
    version: integer('version').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
    /** When it last went live; null until launched. */
    launchedAt: ts('launched_at'),
  },
  (t) => [
    uniqueIndex('city_registry_name_uq').on(sql`lower(${t.name})`),
    check(
      'city_registry_ck',
      sql`${t.slug} ~ '^[a-z]+(-[a-z]+)*$' and char_length(${t.slug}) between 2 and 40
        and ${t.stateCode} ~ '^[0-9]{2}$'
        and ${t.status} in ('planned', 'live', 'paused')
        and cardinality(${t.pincodePrefixes}) <= 200
        and cardinality(${t.aliases}) <= 10
        and (${t.status} = 'planned' or ${t.launchedAt} is not null)`,
    ),
  ],
);

export type City = typeof cities.$inferSelect;
