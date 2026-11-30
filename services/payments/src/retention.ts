// Retention (payments-ledger.md §11, SVC-13): the aggregator's raw webhook bodies carry the payer's
// contact, email, VPA and card or bank details. Processing uses only the parsed event, so the raw
// body is kept for forensics for 90 days, then erased; the row, its parsed event and its times
// stay with the ledger's records. server.ts runs the purge at start-up and on a timer, in small
// batches with locked rows skipped, so any number of instances can run it at once.
import { withinRetention, type Clock } from '@platform/kernel';
import { emitMetric, reportPurgeSkipped, type Logger } from '@platform/kernel/logger';
import type { Db } from '@platform/outbox';
import { and, inArray, isNotNull, lte, sql } from 'drizzle-orm';
import { providerEvents } from './db/schema';
import { LIMIT_DEFAULTS, shippedLimits, type Limits } from './limits';

/**
 * As Communications keeps message variables (ADR-0008, compliance note §5.7); the register's
 * `privacy.retention.webhook_payloads_days` (configuration.md S3).
 */
export const PAYLOAD_RETENTION_DAYS = LIMIT_DEFAULTS['privacy.retention.webhook_payloads_days'];
/** Rows per update statement. */
export const PURGE_BATCH_SIZE = 1_000;

const DAY_MS = 24 * 60 * 60_000;

/** Rows erased by one purge, per kind. */
export interface PurgeCounts {
  providerPayloads: number;
}

export interface RetentionDeps {
  db: Db;
  clock: Clock;
  logger?: Logger | false | undefined;
  batchSize?: number;
  limits?: Limits | undefined;
}

export function createPayloadRetention({
  db,
  clock,
  logger,
  batchSize = PURGE_BATCH_SIZE,
  limits = shippedLimits,
}: RetentionDeps) {
  /** Erases one batch of bodies received at or before the cutoff. Locked rows are left to others. */
  async function eraseBatch(cutoff: Date): Promise<number> {
    const due = db
      .select({ id: providerEvents.id })
      .from(providerEvents)
      .where(and(isNotNull(providerEvents.payload), lte(providerEvents.receivedAt, cutoff)))
      .limit(batchSize)
      .for('update', { skipLocked: true });
    const erased = await db
      .update(providerEvents)
      // SQL NULL, not a JSON null: the row then leaves the scan's index.
      .set({ payload: sql`null` })
      .where(inArray(providerEvents.id, due))
      .returning({ id: providerEvents.id });
    return erased.length;
  }

  return {
    /** Erases every body past retention; `signal` stops it between batches. */
    async purge(signal?: AbortSignal): Promise<PurgeCounts> {
      const now = clock.now();
      // Erasing cannot be undone: only with the retention core-api confirms now, kept within its
      // bounds (configuration.md S3); without it, the purge waits for the next run.
      const key = 'privacy.retention.webhook_payloads_days';
      const confirmed = await limits.confirmedNumber(key);
      if (confirmed === null) {
        if (logger) reportPurgeSkipped(logger, { namespace: 'platform/payments', key }, now);
        return { providerPayloads: 0 };
      }
      const keep = withinRetention(key, confirmed);
      const cutoff = new Date(now.getTime() - keep * DAY_MS);
      let total = 0;
      let handled = batchSize;
      while (handled >= batchSize && !signal?.aborted) {
        handled = await eraseBatch(cutoff);
        total += handled;
      }
      const purged: PurgeCounts = { providerPayloads: total };
      if (logger) {
        logger.info({ purged, cutoff: cutoff.toISOString() }, 'retention purge done');
        emitMetric(
          logger,
          { namespace: 'platform/payments', name: 'RetentionPurgedRows', value: total },
          now,
        );
      }
      return purged;
    },
  };
}
