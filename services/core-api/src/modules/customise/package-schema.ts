// Configuration imports (docs/design/adaptability.md §10.1, R3-36): a package file imported here,
// its manifest, and each item with the admin's decision and the draft it became. Nothing reaches
// the registers until the import is activated, in one transaction. No secrets or personal data
// (A7): a package holding either is refused before it is stored.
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
import type { EntryDecision, ImportStatus } from './package-rules';

const ts = (name: string) => timestamp(name, { withTimezone: true });

/** jsonb as the driver parses it (see schema.ts). */
const jsonValue = <T>() =>
  customType<{ data: T; driverData: unknown }>({
    dataType: () => 'jsonb',
    toDriver: (value) => JSON.stringify(value),
  });

/** One item of an import, as stored: the package's item, the checks here and the decision. */
export interface ImportEntry {
  /** `1`, `2`, … in the package's order. */
  id: string;
  kind: string;
  key: string;
  revision: number;
  body: unknown;
  checksum: string;
  requires: { kind: string; key: string }[];
  environmentSpecific: boolean;
  /** Why it cannot be accepted here (a kind this release lacks, a body that does not fit). */
  problems: string[];
  decision: EntryDecision | null;
  /** The draft it became when accepted (`cfi_…` or `cfv_…`). */
  draftId: string | null;
  /**
   * A setting's value in force here when it was accepted (`cfv_…`), null when none: activation
   * refuses (`ITEM_STALE`) when another is in force by then, as `base_revision` does for items.
   */
  baseValueId?: string | null | undefined;
  decidedBy: string | null;
  decidedAt: string | null;
}

export const configImports = pgTable(
  'config_imports',
  {
    id: text('id').primaryKey(),
    /** The manifest's `packageId` and `packageVersion`. */
    packageId: text('package_id').notNull(),
    packageVersion: integer('package_version').notNull(),
    producedAt: ts('produced_at').notNull(),
    producedBy: text('produced_by').notNull(),
    /** The image's version and the deployment it was produced on. */
    release: text('release').notNull(),
    environment: text('environment').notNull(),
    kinds: jsonValue<string[]>()('kinds').notNull(),
    /** The uploaded file's SHA-256. */
    sha256: text('sha256').notNull(),
    entries: jsonValue<ImportEntry[]>()('entries').notNull(),
    status: text('status').$type<ImportStatus>().notNull(),
    importedBy: text('imported_by').notNull(),
    importedAt: ts('imported_at').notNull(),
    activatedBy: text('activated_by'),
    activatedAt: ts('activated_at'),
    closedBy: text('closed_by'),
    closedAt: ts('closed_at'),
  },
  (t) => [
    // One open import of a file at a time.
    uniqueIndex('config_imports_open_file_uq')
      .on(t.sha256)
      .where(sql`${t.status} = 'open'`),
    index('config_imports_imported_idx').on(t.importedAt),
    check(
      'config_imports_ck',
      sql`${t.status} in ('open', 'activated', 'discarded')
        and ${t.sha256} ~ '^[0-9a-f]{64}$'
        and char_length(${t.packageId}) between 1 and 64
        and ${t.packageVersion} >= 0
        and char_length(${t.producedBy}) between 1 and 64
        and char_length(${t.release}) between 1 and 100
        and char_length(${t.environment}) between 1 and 40
        and jsonb_typeof(${t.kinds}) = 'array'
        and jsonb_typeof(${t.entries}) = 'array'
        and octet_length(${t.entries}::text) <= 16777216
        and (${t.status} <> 'activated' or (${t.activatedBy} is not null and ${t.activatedAt} is not null))
        and (${t.status} <> 'discarded' or (${t.closedBy} is not null and ${t.closedAt} is not null))`,
    ),
  ],
);

export type ConfigImport = typeof configImports.$inferSelect;
