// Configuration versions (docs/design/adaptability.md §10.3; R3-38): one row per activation (one
// draft, values saved together, an import), numbered in order, written in the activation's own
// transaction. Never changed or deleted (migration 0148's trigger): a rollback reads them.
import { sql } from 'drizzle-orm';
import {
  check,
  customType,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import type { VersionedValue } from '../settings';
import type { VersionedItem, VersionSource } from './version-rules';

/** jsonb as the driver parses it (see schema.ts). */
const jsonValue = <T>() =>
  customType<{ data: T; driverData: unknown }>({
    dataType: () => 'jsonb',
    toDriver: (value) => JSON.stringify(value),
  });

export const configVersions = pgTable(
  'config_versions',
  {
    id: text('id').primaryKey(),
    /** 1, 2, … in this deployment, taken under the register's counter lock. */
    number: integer('number').notNull(),
    label: text('label').notNull(),
    source: text('source').$type<VersionSource>().notNull(),
    /** The configuration import (`cpi_…`) a package version activated. */
    packageId: text('package_id'),
    /**
     * The setting rows it activated, each with the value its scope read before: an import of up
     * to 8 MB keeps each value twice, so the bound is 20 MB.
     */
    settings: jsonValue<VersionedValue[]>()('settings').notNull(),
    /** The item revisions it activated or retired, each with the revision in force before. */
    items: jsonValue<VersionedItem[]>()('items').notNull(),
    createdBy: text('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    uniqueIndex('config_versions_number_uq').on(t.number),
    check(
      'config_versions_ck',
      sql`${t.number} >= 1
        and ${t.source} in ('draft', 'batch', 'package')
        and ((${t.source} = 'package') = (${t.packageId} is not null))
        and char_length(${t.label}) between 1 and 200
        and jsonb_typeof(${t.settings}) = 'array'
        and jsonb_typeof(${t.items}) = 'array'
        and jsonb_array_length(${t.settings}) + jsonb_array_length(${t.items}) >= 1
        and octet_length(${t.settings}::text) <= 20971520
        and octet_length(${t.items}::text) <= 2097152
        and char_length(${t.createdBy}) between 1 and 64`,
    ),
  ],
);

export type ConfigVersion = typeof configVersions.$inferSelect;
