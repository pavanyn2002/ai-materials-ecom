// Inbox retention (docs/design/messaging.md Q3, operations-gaps.md O4): message bodies in the
// inbox are kept a year, then erased. Conversations stay, with their `last_*_at` as they were, so
// a thread still opens with whatever history is left. server.ts runs the purge on a timer. It
// deletes in small batches so a backlog never holds long locks, and any number of instances can
// run it at once (Identity's pattern, security-and-load.md §4).
import type { Clock } from '@platform/kernel';
import { emitMetric, reportPurgeSkipped, type Logger } from '@platform/kernel/logger';
import type { Db } from '@platform/outbox';
import { inArray, lte } from 'drizzle-orm';
import { conversationMessages } from './db/schema';
import { confirmedRetention, shippedCommsSettings, type CommsSettings } from './settings';

/**
 * A year, as Identity counts it: 366 days, so a leap day never cuts it short. Messages go once
 * they are this old.
 */
export const RETENTION_DAYS = 366;
/** Rows per delete statement. */
export const PURGE_BATCH_SIZE = 1_000;

const DAY_MS = 24 * 60 * 60_000;

export interface RetentionDeps {
  db: Db;
  clock: Clock;
  logger?: Logger | false | undefined;
  batchSize?: number;
  /** `privacy.retention.inbox_days` on core-api's register (configuration.md S3). */
  settings?: CommsSettings | undefined;
}

export function createRetention({
  db,
  clock,
  logger,
  batchSize = PURGE_BATCH_SIZE,
  settings = shippedCommsSettings,
}: RetentionDeps) {
  /** Deletes one batch of messages created at or before the cutoff. Locked rows are left to others. */
  async function deleteBatch(cutoff: Date): Promise<number> {
    const due = db
      .select({ id: conversationMessages.id })
      .from(conversationMessages)
      .where(lte(conversationMessages.createdAt, cutoff))
      .limit(batchSize)
      .for('update', { skipLocked: true });
    const deleted = await db
      .delete(conversationMessages)
      .where(inArray(conversationMessages.id, due))
      .returning({ id: conversationMessages.id });
    return deleted.length;
  }

  return {
    /**
     * Erases every message past retention, batch by batch until one comes back short; `signal`
     * stops it between batches. Returns how many went.
     */
    async purgeMessages(signal?: AbortSignal): Promise<number> {
      const now = clock.now();
      const key = 'privacy.retention.inbox_days';
      const confirmed = await confirmedRetention(settings, key);
      if (confirmed === null) {
        if (logger) reportPurgeSkipped(logger, { namespace: 'platform/comms', key }, now);
        return 0;
      }
      const cutoff = new Date(now.getTime() - Math.max(confirmed, RETENTION_DAYS) * DAY_MS);
      let purged = 0;
      let handled = batchSize;
      while (handled >= batchSize && !signal?.aborted) {
        handled = await deleteBatch(cutoff);
        purged += handled;
      }

      if (logger) {
        logger.info({ purged, cutoff: cutoff.toISOString() }, 'inbox retention purge done');
        emitMetric(
          logger,
          { namespace: 'platform/comms', name: 'MessagesPurged', value: purged },
          now,
        );
      }
      return purged;
    },
  };
}

export type Retention = ReturnType<typeof createRetention>;
