// Data requests (docs/design/data-rights.md §2): a person's export or erasure and each part's
// progress. Nothing here is personal data beyond the person's id; the parts' JSON waits in object
// storage, and blockers and outcomes carry ids, counts and plain words only.
import type { ErasureBlocker, LegalHold } from '@platform/contracts/data-rights';
import { sql } from 'drizzle-orm';
import {
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

const ts = (name: string) => timestamp(name, { withTimezone: true });

export type DataRequestKind = 'export' | 'erasure';
export type DataRequestStatus =
  | 'cooling_off'
  | 'in_progress'
  | 'ready'
  | 'needs_person'
  | 'done'
  | 'expired'
  | 'cancelled'
  | 'rejected';
export type DataRequestAttention = 'blocked' | 'part_failed' | 'bundle_failed';

/** A blocker as the request keeps it: which part found it. */
export type RequestBlocker = ErasureBlocker & { part: string };

/** An erasure's result, part by part (§2 `summary`). */
export type ErasureSummary = {
  part: string;
  deleted: Record<string, number>;
  detached: Record<string, number>;
  held: LegalHold[];
}[];

export const privacyRequests = pgTable(
  'privacy_requests',
  {
    id: text('id').primaryKey(),
    userId: text('user_id').notNull(),
    kind: text('kind').$type<DataRequestKind>().notNull(),
    status: text('status').$type<DataRequestStatus>().notNull(),
    attention: text('attention').$type<DataRequestAttention>(),
    blockers: jsonb('blockers').$type<RequestBlocker[]>(),
    verifiedAt: ts('verified_at').notNull(),
    /**
     * A3 (dpdp-loose-ends.md): the account consent the person acted under, by Identity's id (null
     * when they had none), and the privacy notice's version: that consent's, or the one in force.
     */
    consentId: text('consent_id'),
    noticeVersion: text('notice_version'),
    eraseAfter: ts('erase_after'),
    bundleMediaId: text('bundle_media_id'),
    readyAt: ts('ready_at'),
    expiresAt: ts('expires_at'),
    summary: jsonb('summary').$type<ErasureSummary>(),
    completedAt: ts('completed_at'),
    cancelledAt: ts('cancelled_at'),
    closedBy: text('closed_by'),
    closeReason: text('close_reason'),
    nextRunAt: ts('next_run_at'),
    leasedUntil: ts('leased_until'),
    createdAt: ts('created_at').notNull(),
    updatedAt: ts('updated_at').notNull(),
  },
  (t) => [
    // I8: one open request of each kind per person.
    uniqueIndex('privacy_requests_open_uq')
      .on(t.userId, t.kind)
      .where(sql`${t.status} in ('cooling_off', 'in_progress', 'needs_person')`),
    index('privacy_requests_due_idx')
      .on(t.nextRunAt)
      .where(sql`${t.nextRunAt} is not null`),
    index('privacy_requests_queue_idx').on(t.status, t.createdAt),
    index('privacy_requests_user_idx').on(t.userId, t.createdAt),
  ],
);

export const privacyRequestParts = pgTable(
  'privacy_request_parts',
  {
    requestId: text('request_id')
      .notNull()
      .references(() => privacyRequests.id),
    part: text('part').notNull(),
    /** Erasure runs parts in this order, Identity last (I6). */
    position: integer('position').notNull(),
    status: text('status').$type<'pending' | 'done'>().notNull(),
    attempts: integer('attempts').notNull().default(0),
    /** An error code, never a message (I7). */
    lastError: text('last_error'),
    nextAttemptAt: ts('next_attempt_at'),
    /** Export: where the part's JSON waits for the bundle. */
    stagedKey: text('staged_key'),
    /** Erasure: the part's counts and holds. */
    outcome: jsonb('outcome').$type<ErasureSummary[number]>(),
    doneAt: ts('done_at'),
  },
  (t) => [primaryKey({ name: 'privacy_request_parts_pk', columns: [t.requestId, t.part] })],
);
