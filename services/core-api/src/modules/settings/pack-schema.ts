// Rule packs (docs/design/configuration.md §2, §10 S5): an imported pack file, its row-by-row diff
// and decisions (the manifest) and who imported, reviewed and activated it. Its rows reach
// `config_values` only when a second person activates the pack, each with the pack's id; the
// reminders sent for a coming financial year are kept so each goes once.
import { sql } from 'drizzle-orm';
import {
  check,
  customType,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import type { PackManifest, PackStatus } from './pack-rules';

const ts = (name: string) => timestamp(name, { withTimezone: true });

/** jsonb as the driver parses it (see schema.ts). */
const jsonValue = <T>() =>
  customType<{ data: T; driverData: unknown }>({
    dataType: () => 'jsonb',
    toDriver: (value) => JSON.stringify(value),
  });

export const configPacks = pgTable(
  'config_packs',
  {
    id: text('id').primaryKey(),
    /** The pack's code and version, e.g. `IN-FY2026-27` v1. */
    pack: text('pack').notNull(),
    version: integer('version').notNull(),
    country: text('country').notNull(),
    title: text('title'),
    note: text('note'),
    /** Q13: the uploaded file's SHA-256. */
    sha256: text('sha256').notNull(),
    manifest: jsonValue<PackManifest>()('manifest').notNull(),
    status: text('status').$type<PackStatus>().notNull(),
    importedBy: text('imported_by').notNull(),
    importedAt: ts('imported_at').notNull(),
    reviewedBy: text('reviewed_by'),
    reviewedAt: ts('reviewed_at'),
    activatedBy: text('activated_by'),
    activatedAt: ts('activated_at'),
    closedBy: text('closed_by'),
    closedAt: ts('closed_at'),
  },
  (t) => [
    // Q13: one open or active copy of a file at a time; a version activates once.
    uniqueIndex('config_packs_open_file_uq')
      .on(t.sha256)
      .where(sql`${t.status} in ('draft', 'reviewed', 'active')`),
    uniqueIndex('config_packs_active_version_uq')
      .on(t.pack, t.version)
      .where(sql`${t.status} = 'active'`),
    index('config_packs_imported_idx').on(t.importedAt),
    check(
      'config_packs_ck',
      sql`${t.status} in ('draft', 'reviewed', 'active', 'rejected')
        and ${t.sha256} ~ '^[0-9a-f]{64}$'
        and char_length(${t.pack}) <= 40 and ${t.version} between 1 and 999
        and (${t.title} is null or char_length(${t.title}) <= 200)
        and (${t.note} is null or char_length(${t.note}) <= 1000)
        and (${t.status} not in ('reviewed', 'active') or ${t.reviewedBy} is not null)
        and (${t.status} <> 'active' or (${t.activatedBy} is not null
          and ${t.activatedBy} <> ${t.importedBy} and ${t.activatedBy} <> ${t.reviewedBy}))
        and (${t.status} <> 'rejected' or ${t.closedBy} is not null)`,
    ),
  ],
);

/** §10 S5: one reminder per financial year and week of March. */
export const configReminders = pgTable('config_reminders', {
  /** `<financial year>:w<week>`, e.g. `2027-28:w1`. */
  id: text('id').primaryKey(),
  keys: jsonValue<string[]>()('keys').notNull(),
  sentAt: ts('sent_at').notNull(),
});

export type ConfigPack = typeof configPacks.$inferSelect;
