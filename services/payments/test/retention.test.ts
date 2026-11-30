// Retention of raw webhook bodies (payments-ledger.md §11, SVC-13): kept 90 days for forensics,
// then erased; the parsed event that processing uses stays with the row.
import type { Logger } from '@platform/kernel/logger';
import { asc, isNotNull } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { providerEvents } from '../src/db/schema';
import { createPayloadRetention, PAYLOAD_RETENTION_DAYS } from '../src/retention';
import { fundedHold, openIntent } from './fixtures';
import { startHarness, type Harness } from './harness';

let h: Harness;

beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.reset();
});

const DAY = 24 * 60 * 60_000;
const retention = (options: { batchSize?: number; logger?: Logger } = {}) =>
  createPayloadRetention({ db: h.service.db, clock: h.clock, ...options });
const rows = () =>
  h.service.db.select().from(providerEvents).orderBy(asc(providerEvents.receivedAt));
const kept = async () =>
  (await h.service.db.select().from(providerEvents).where(isNotNull(providerEvents.payload)))
    .length;

/** A webhook the aggregator sent: a failed payment, carrying the payer's details. */
const failedPayment = async (n: number) => {
  const { intent } = await openIntent(h, { purposeRef: `ord_${n}` });
  await h.webhook({
    type: 'payment.failed',
    providerOrderRef: intent.providerOrderRef,
    providerPaymentRef: `pay_fail_${n}`,
    failureCode: 'card_declined',
  });
};

describe('raw webhook retention', () => {
  it(`erases bodies ${PAYLOAD_RETENTION_DAYS} days old and keeps the parsed event`, async () => {
    expect(PAYLOAD_RETENTION_DAYS).toBe(90);
    await fundedHold(h);
    const [received] = await rows();
    expect(received?.payload).toMatchObject({ type: 'payment.captured' });

    h.clock.advance(PAYLOAD_RETENTION_DAYS * DAY - 60_000);
    expect(await retention().purge()).toEqual({ providerPayloads: 0 });
    h.clock.advance(60_000);
    expect(await retention().purge()).toEqual({ providerPayloads: 1 });

    const [erased] = await rows();
    expect(erased).toMatchObject({
      id: received?.id,
      payload: null,
      event: received?.event,
      processedAt: received?.processedAt,
      eventType: 'payment.captured',
    });
    expect(await retention().purge()).toEqual({ providerPayloads: 0 });
  });

  it('erases nothing without a retention core-api confirms, and keeps a longer one (S3)', async () => {
    await fundedHold(h);
    h.clock.advance(PAYLOAD_RETENTION_DAYS * DAY);
    const [info, warn] = [vi.fn(), vi.fn()];
    const unconfirmed = createPayloadRetention({
      db: h.service.db,
      clock: h.clock,
      logger: { info, warn } as unknown as Logger,
      limits: { number: async () => 90, confirmedNumber: async () => null },
    });
    expect(await unconfirmed.purge()).toEqual({ providerPayloads: 0 });
    // Every skipped run is a warning and a metric an alarm can see.
    expect(warn).toHaveBeenCalledWith(
      { key: 'privacy.retention.webhook_payloads_days' },
      'retention not confirmed by core-api; purge skipped',
    );
    expect(info).toHaveBeenCalledWith(
      expect.objectContaining({ RetentionPurgeSkipped: 1 }),
      'metric RetentionPurgeSkipped',
    );
    const longer = createPayloadRetention({
      db: h.service.db,
      clock: h.clock,
      limits: { number: async () => 90, confirmedNumber: async () => 365 },
    });
    expect(await longer.purge()).toEqual({ providerPayloads: 0 });
    expect(await retention().purge()).toEqual({ providerPayloads: 1 });
  });

  it('erases a backlog in batches and leaves rows another instance has locked', async () => {
    for (let n = 1; n <= 5; n += 1) await failedPayment(n);
    const [held] = await rows();
    h.clock.advance(PAYLOAD_RETENTION_DAYS * DAY);
    const other = await h.service.pool.connect();
    try {
      await other.query('begin');
      await other.query('select 1 from provider_events where id = $1 for update', [held?.id]);
      expect(await retention({ batchSize: 2 }).purge()).toEqual({ providerPayloads: 4 });
    } finally {
      await other.query('rollback');
      other.release();
    }
    expect(await kept()).toBe(1);
    expect(await retention({ batchSize: 2 }).purge()).toEqual({ providerPayloads: 1 });
  });

  it('stops before the next batch once shutdown aborts it', async () => {
    for (let n = 1; n <= 3; n += 1) await failedPayment(n);
    h.clock.advance(PAYLOAD_RETENTION_DAYS * DAY);
    const shutdown = new AbortController();
    shutdown.abort();
    expect(await retention({ batchSize: 2 }).purge(shutdown.signal)).toEqual({
      providerPayloads: 0,
    });
    expect(await kept()).toBe(3);
  });

  it('logs what it erased and emits the count as a metric', async () => {
    await failedPayment(1);
    h.clock.advance(PAYLOAD_RETENTION_DAYS * DAY);
    const info = vi.fn();
    await retention({ logger: { info } as unknown as Logger }).purge();
    expect(info).toHaveBeenCalledWith(
      {
        purged: { providerPayloads: 1 },
        cutoff: new Date(h.clock.now().getTime() - PAYLOAD_RETENTION_DAYS * DAY).toISOString(),
      },
      'retention purge done',
    );
    expect(info).toHaveBeenCalledWith(
      expect.objectContaining({ RetentionPurgedRows: 1 }),
      'metric RetentionPurgedRows',
    );
  });
});
