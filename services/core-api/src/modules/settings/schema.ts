// The register of setting values (docs/design/configuration.md §2, C2, D33): append-only rows, never
// edited once active; a change is a new row from its date. No personal data: values are business
// facts, and `brand.legal.*` values are printed on invoices.
import { sql } from 'drizzle-orm';
import {
  bigint,
  check,
  customType,
  index,
  pgTable,
  smallint,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import type { ValueStatus } from './activation-rules';
import type { SettingApproval } from './registry';

const ts = (name: string) => timestamp(name, { withTimezone: true });

/**
 * jsonb as the driver parses it. Drizzle's own `jsonb` parses a string a second time, so a text
 * value such as the SAC `"998599"` would come back as the number 998599.
 */
const jsonValue = customType<{ data: unknown; driverData: unknown }>({
  dataType: () => 'jsonb',
  toDriver: (value) => JSON.stringify(value),
});

export const configValues = pgTable(
  'config_values',
  {
    id: text('id').primaryKey(),
    key: text('key').notNull(),
    scope: text('scope').notNull(),
    value: jsonValue('value').notNull(),
    /** Set at drafting for dated keys; at activation for immediate ones. */
    validFrom: ts('valid_from'),
    status: text('status').$type<ValueStatus>().notNull(),
    /** The registry's approval when drafted (C5), so the CHECK below can hold the second person. */
    approval: text('approval').$type<SettingApproval>().notNull(),
    citation: text('citation'),
    note: text('note'),
    /** The rule pack it came from (S5); null when staff entered it. */
    packId: text('pack_id'),
    /** The configuration import (`cpi_…`, adaptability.md §10.1) that drafted it; null otherwise. */
    packageId: text('package_id'),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
    activatedBy: text('activated_by'),
    activatedAt: ts('activated_at'),
    closedBy: text('closed_by'),
    closedAt: ts('closed_at'),
  },
  (t) => [
    // C2: one active row per key, scope and start.
    uniqueIndex('config_values_active_uq')
      .on(t.key, t.scope, t.validFrom)
      .where(sql`${t.status} = 'active'`),
    index('config_values_drafts_idx')
      .on(t.createdAt)
      .where(sql`${t.status} = 'draft'`),
    index('config_values_key_idx').on(t.key, t.scope, t.createdAt),
    check(
      'config_values_ck',
      sql`${t.status} in ('draft', 'active', 'rejected', 'withdrawn')
        and ${t.approval} in ('one', 'two')
        and char_length(${t.key}) <= 100 and char_length(${t.scope}) <= 200
        and (${t.status} <> 'active' or (${t.validFrom} is not null and ${t.activatedBy} is not null))
        and (${t.approval} = 'one' or ${t.createdBy} = 'system' or ${t.activatedBy} is null or ${t.activatedBy} <> ${t.createdBy})
        and (${t.citation} is null or char_length(${t.citation}) <= 500)
        and (${t.note} is null or char_length(${t.note}) <= 500)`,
    ),
  ],
);

/** One row: bumped with every activation and withdrawal, so readers know to reload (C9). */
export const configRevision = pgTable(
  'config_revision',
  {
    id: smallint('id').primaryKey(),
    revision: bigint('revision', { mode: 'bigint' }).notNull(),
  },
  (t) => [check('config_revision_ck', sql`${t.id} = 1 and ${t.revision} >= 0`)],
);

export type ConfigValue = typeof configValues.$inferSelect;
