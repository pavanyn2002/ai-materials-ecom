// Retention (identity.md §2, compliance note §5.7): sign-in codes, sessions and access logs are
// kept for a year, then erased. The audit rows of staff administration (roles, provisioning,
// service clients, organisations) are not access logs and stay (PRD §16). server.ts runs the purge on a timer. It deletes in small batches
// so a backlog never holds long locks, and any number of instances can run it at once.
import { withinRetention, type Clock } from '@platform/kernel';
import { emitMetric, reportPurgeSkipped, type Logger } from '@platform/kernel/logger';
import type { Db } from '@platform/outbox';
import { and, eq, inArray, isNotNull, isNull, like, lte, or, type SQL } from 'drizzle-orm';
import type { PgColumn, PgTable } from 'drizzle-orm/pg-core';
import { auditLog, otpChallenges, sessions, staffHandoffs, staffLogins } from './db/schema';
import { shippedIdentitySettings, type IdentitySettings } from './settings';

/**
 * DPDP Rule 8(3) asks for at least a year, so a year here is 366 days: a leap day never cuts it
 * short. Rows go once they are this old.
 */
export const RETENTION_DAYS = 366;
/** Rows per delete statement. */
export const PURGE_BATCH_SIZE = 1_000;

const DAY_MS = 24 * 60 * 60_000;

/** The audit rows that are access logs: sessions opened, switched and ended, and staff sign-ins. */
const ACCESS_LOG = or(like(auditLog.action, 'session.%'), eq(auditLog.action, 'staff.signed_in'));

/** Rows erased by one purge, per table. */
export interface PurgeCounts {
  otpChallenges: number;
  sessions: number;
  staffHandoffs: number;
  staffLogins: number;
  auditLog: number;
}

/** A run that erased nothing: core-api did not confirm the retention. */
const SKIPPED: PurgeCounts = {
  otpChallenges: 0,
  sessions: 0,
  staffHandoffs: 0,
  staffLogins: 0,
  auditLog: 0,
};

export interface RetentionDeps {
  db: Db;
  clock: Clock;
  logger?: Logger | false | undefined;
  batchSize?: number;
  /** `privacy.retention.access_logs_days` on core-api's register (configuration.md S3). */
  settings?: IdentitySettings | undefined;
}

/**
 * A session nobody can use and nothing has touched for a year: issued, last seen and (when
 * revoked) revoked by the cutoff. Sessions live at most 180 days, so this is any session a year
 * after its last use; the last condition, the inverse of `resolve`, never lets a live one go.
 */
function finishedSessions(cutoff: Date, now: Date) {
  return and(
    // Implied by last_seen_at; it lets the purge use sessions_issued_idx.
    lte(sessions.issuedAt, cutoff),
    lte(sessions.lastSeenAt, cutoff),
    or(isNull(sessions.revokedAt), lte(sessions.revokedAt, cutoff)),
    or(
      isNotNull(sessions.revokedAt),
      lte(sessions.expiresAt, now),
      lte(sessions.absoluteExpiresAt, now),
    ),
  );
}

export function createRetention({
  db,
  clock,
  logger,
  batchSize = PURGE_BATCH_SIZE,
  settings = shippedIdentitySettings,
}: RetentionDeps) {
  /** Runs `batch` until one comes back short or the run is stopped; returns the total. */
  async function drain(batch: () => Promise<number>, signal?: AbortSignal): Promise<number> {
    let total = 0;
    let handled = batchSize;
    while (handled >= batchSize && !signal?.aborted) {
      handled = await batch();
      total += handled;
    }
    return total;
  }

  /** Deletes one batch of rows created at or before the cutoff. Locked rows are left to others. */
  async function deleteOlder(
    table: PgTable,
    key: PgColumn,
    createdAt: PgColumn,
    cutoff: Date,
    only?: SQL,
  ) {
    const due = db
      .select({ key })
      .from(table)
      .where(and(lte(createdAt, cutoff), only))
      .limit(batchSize)
      .for('update', { skipLocked: true });
    const deleted = await db.delete(table).where(inArray(key, due)).returning({ key });
    return deleted.length;
  }

  /** Deletes one batch of finished sessions and the staff hand-off codes that point at them. */
  async function deleteSessions(cutoff: Date, now: Date) {
    return db.transaction(async (tx) => {
      const due = await tx
        .select({ id: sessions.id })
        .from(sessions)
        .where(finishedSessions(cutoff, now))
        .limit(batchSize)
        .for('update', { skipLocked: true });
      const ids = due.map((row) => row.id);
      if (ids.length === 0) return { sessions: 0, staffHandoffs: 0 };
      const handoffs = await tx
        .delete(staffHandoffs)
        .where(inArray(staffHandoffs.sessionId, ids))
        .returning({ codeHash: staffHandoffs.codeHash });
      await tx.delete(sessions).where(inArray(sessions.id, ids));
      return { sessions: ids.length, staffHandoffs: handoffs.length };
    });
  }

  /** Drains finished sessions; counts the hand-off codes that went with them. */
  async function purgeSessions(cutoff: Date, now: Date, signal?: AbortSignal) {
    let handoffs = 0;
    const purged = await drain(async () => {
      const batch = await deleteSessions(cutoff, now);
      handoffs += batch.staffHandoffs;
      return batch.sessions;
    }, signal);
    return { sessions: purged, staffHandoffs: handoffs };
  }

  return {
    /** Erases every row past retention; `signal` stops it between batches. */
    async purge(signal?: AbortSignal): Promise<PurgeCounts> {
      const now = clock.now();
      // Erasing cannot be undone: only with the retention core-api confirms now, never below the
      // year DPDP r.8(3) requires nor above the registry's bound; without it, the next run.
      const key = 'privacy.retention.access_logs_days';
      const confirmed = await settings.confirmedNumber(key);
      if (confirmed === null) {
        if (logger) reportPurgeSkipped(logger, { namespace: 'platform/identity', key }, now);
        return SKIPPED;
      }
      const days = withinRetention(key, confirmed);
      const cutoff = new Date(now.getTime() - days * DAY_MS);
      const older = (table: PgTable, key: PgColumn, createdAt: PgColumn, only?: SQL) =>
        drain(() => deleteOlder(table, key, createdAt, cutoff, only), signal);

      const logins = await older(staffLogins, staffLogins.stateHash, staffLogins.createdAt);
      const handoffs = await older(staffHandoffs, staffHandoffs.codeHash, staffHandoffs.createdAt);
      const finished = await purgeSessions(cutoff, now, signal);
      const codes = await older(otpChallenges, otpChallenges.id, otpChallenges.createdAt);
      const audit = await older(auditLog, auditLog.id, auditLog.createdAt, ACCESS_LOG);
      const purged: PurgeCounts = {
        otpChallenges: codes,
        sessions: finished.sessions,
        staffHandoffs: handoffs + finished.staffHandoffs,
        staffLogins: logins,
        auditLog: audit,
      };

      if (logger) {
        logger.info({ purged, cutoff: cutoff.toISOString() }, 'retention purge done');
        emitMetric(
          logger,
          {
            namespace: 'platform/identity',
            name: 'RetentionPurgedRows',
            value: Object.values(purged).reduce((sum, count) => sum + count, 0),
          },
          now,
        );
      }
      return purged;
    },
  };
}
