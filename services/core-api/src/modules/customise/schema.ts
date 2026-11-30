// The definition register (docs/design/adaptability.md §3, A1, D-ADAPT-2): one row per revision of
// a structural definition, never edited once drafted (migration 0131's guard); a change is a new
// revision. No personal data, records or secrets (A7): bodies are business structure.
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  customType,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';
import type { ItemStatus } from './activation-rules';

const ts = (name: string) => timestamp(name, { withTimezone: true });

/** jsonb as the driver parses it (as `config_values.value`: drizzle's own parses twice). */
const jsonBody = customType<{ data: unknown; driverData: unknown }>({
  dataType: () => 'jsonb',
  toDriver: (value) => JSON.stringify(value),
});

export const configItems = pgTable(
  'config_items',
  {
    id: text('id').primaryKey(),
    /** Registered in code (`defineItemKind`). */
    kind: text('kind').notNull(),
    /** Stable within the kind. */
    key: text('key').notNull(),
    /** 1, 2, … per kind and key, taken when drafted. */
    revision: integer('revision').notNull(),
    /** The revision active when this one was drafted; it activates only over that one (A1). */
    baseRevision: integer('base_revision'),
    /** The kind's schema output. */
    body: jsonBody('body').notNull(),
    /** SHA-256 of the body's canonical JSON: what audits and packages compare. */
    bodySha256: text('body_sha256').notNull(),
    status: text('status').$type<ItemStatus>().notNull(),
    /** D-ADAPT-3, computed when drafted, so the CHECK below holds the second person. */
    twoPerson: boolean('two_person').notNull(),
    /** Dated kinds: set when drafted; others: set as it activates. */
    validFrom: ts('valid_from'),
    citation: text('citation'),
    note: text('note'),
    createdBy: text('created_by').notNull(),
    createdAt: ts('created_at').notNull(),
    activatedBy: text('activated_by'),
    activatedAt: ts('activated_at'),
    /** Who rejected, withdrew, retired or disabled it (`system` at boot), and when. */
    closedBy: text('closed_by'),
    closedAt: ts('closed_at'),
    /** A5: why the release no longer takes it. */
    disabledReason: text('disabled_reason'),
    /** The configuration import (`cpi_…`, §10.1) that drafted it; null when staff did. */
    packageId: text('package_id'),
    /** The preview (`cpv_…`, §10.2) it was activated after (A6); null when none was needed. */
    previewId: text('preview_id'),
  },
  (t) => [
    // A1: one revision in force per kind and key at a time (a dated one's predecessor is
    // superseded at activation and stays in force until it starts).
    uniqueIndex('config_items_active_uq')
      .on(t.kind, t.key)
      .where(sql`${t.status} = 'active'`),
    uniqueIndex('config_items_revision_uq').on(t.kind, t.key, t.revision),
    index('config_items_drafts_idx')
      .on(t.createdAt)
      .where(sql`${t.status} = 'draft'`),
    check(
      'config_items_ck',
      sql`${t.status} in ('draft', 'active', 'superseded', 'rejected', 'withdrawn', 'disabled')
        and ${t.kind} ~ '^[a-z][a-z0-9_]{1,39}$'
        and ${t.key} ~ '^[a-z][a-z0-9_.:-]{1,79}$'
        and ${t.revision} >= 1
        and (${t.baseRevision} is null or (${t.baseRevision} >= 1 and ${t.baseRevision} < ${t.revision}))
        and ${t.bodySha256} ~ '^[0-9a-f]{64}$'
        and octet_length(${t.body}::text) <= 3145728
        and (${t.status} not in ('active', 'superseded') or (${t.validFrom} is not null and ${t.activatedBy} is not null and ${t.activatedAt} is not null))
        and (not ${t.twoPerson} or ${t.createdBy} = 'system' or ${t.activatedBy} is null or ${t.activatedBy} <> ${t.createdBy})
        and ((${t.status} = 'disabled') = (${t.disabledReason} is not null))
        and (${t.disabledReason} is null or char_length(${t.disabledReason}) between 1 and 1000)
        and (${t.status} not in ('rejected', 'withdrawn', 'disabled') or (${t.closedBy} is not null and ${t.closedAt} is not null))
        and (${t.citation} is null or char_length(${t.citation}) <= 500)
        and (${t.note} is null or char_length(${t.note}) <= 500)`,
    ),
  ],
);

export type ConfigItem = typeof configItems.$inferSelect;
