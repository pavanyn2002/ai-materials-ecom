import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { payouts, reconciliationBreaks } from '../src/db/schema';
import { runJobsOnce } from '../src/jobs';
import { SYSTEM } from '../src/holds/shared';
import { createReconciliationService } from '../src/reconciliation/reconciliation';
import { trialBalance } from '../src/ledger/journal';
import type { SettlementLine } from '../src/providers/types';
import {
  activePayee,
  balance,
  eventTypes,
  fundedHold,
  openIntent,
  releaseHold,
  WORKED,
} from './fixtures';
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
afterEach(async () => {
  expect(await trialBalance(h.service.db)).toBe(0n);
});

/** The harness clock starts at 2026-10-13 11:30 IST. */
const DAY = '2026-10-13';
const LATER = '2026-10-15';

const line = (over: Partial<SettlementLine> & Pick<SettlementLine, 'type' | 'providerRef'>) => ({
  amountPaise: 0n,
  feePaise: 0n,
  taxPaise: 0n,
  occurredAt: h.clock.now(),
  ...over,
});

const finance = () => h.client('finance-1');
/** A day is imported or reconciled once it is over: from 07:00 IST the next morning here. */
const morningAfter = (date: string) => {
  const morning = new Date(Date.parse(`${date}T07:00:00+05:30`) + 24 * 60 * 60_000);
  if (h.clock.now() < morning) h.clock.set(morning);
};
const importDay = (reportDate: string) => {
  morningAfter(reportDate);
  return finance().POST('/v1/settlement-reports/import', { body: { reportDate } });
};
const runDay = (runDate: string) => {
  morningAfter(runDate);
  return finance().POST('/v1/reconciliation/run', { body: { runDate } });
};
const breaks = async () =>
  (await finance().GET('/v1/reconciliation/breaks', { params: { query: {} } })).data?.breaks ?? [];

describe('settlement import and reconciliation', () => {
  it('finds exactly one missing line and one extra line, and posts fees and settlements', async () => {
    const reported = await fundedHold(h, 100_000n);
    await fundedHold(h, 50_000n); // never reported by the aggregator
    h.provider.reports.set(DAY, [
      line({
        type: 'payment',
        providerRef: reported.providerPaymentRef,
        amountPaise: 100_000n,
        feePaise: 2_000n,
        taxPaise: 360n,
      }),
      line({ type: 'payment', providerRef: 'pay_ghost', amountPaise: 7_000n }),
      line({ type: 'settlement', providerRef: 'setl_1', amountPaise: 2_360n }),
    ]);

    const report = await importDay(DAY);
    expect(report.data).toMatchObject({ reportDate: DAY, lineCount: 3 });
    expect((await importDay(DAY)).data?.id).toBe(report.data?.id);
    expect(await balance(h, 'pa_fees_expense')).toBe(2_000n);
    expect(await balance(h, 'itc_receivable')).toBe(360n);
    expect(await balance(h, 'platform_bank')).toBe(2_360n);

    // Within the grace period the unreported capture is not a break yet.
    expect((await runDay(DAY)).data?.breaksFound).toBe(1);
    const run = await runDay(LATER);
    expect(run.data).toMatchObject({ breaksFound: 1, trialBalancePaise: '0' });
    const found = (await breaks()).map((b) => [b.kind, b.amount.amountPaise]).sort();
    expect(found).toEqual([
      ['MISSING_IN_LEDGER', '7000'],
      ['MISSING_IN_REPORT', '50000'],
    ]);
    // Running a day again re-checks it in the same row: one run per day (SVC-23).
    const again = await runDay(LATER);
    expect(again.data).toMatchObject({ id: run.data?.id, breaksFound: 0 });
    const raised = (await eventTypes(h)).filter(
      (t) => t === 'payments.reconciliation.break_found.v1',
    );
    expect(raised).toHaveLength(2);
  });

  it('reconciles today only where a local rehearsal asks for it (RECONCILE_TODAY)', async () => {
    // The harness clock is 2026-10-13 11:30 IST.
    const rehearsal = createReconciliationService({
      db: h.service.db,
      clock: h.clock,
      provider: h.provider,
      reconcileToday: true,
    });
    await expect(rehearsal.run('2026-10-13', SYSTEM)).resolves.toMatchObject({
      runDate: '2026-10-13',
    });
    await expect(rehearsal.run('2026-10-14', SYSTEM)).rejects.toMatchObject({
      code: 'DAY_NOT_OVER',
    });
  });

  it('refuses a day that is not over in India, and a day that does not exist (SVC-23)', async () => {
    // The harness clock is 2026-10-13 11:30 IST.
    const post = (path: '/v1/settlement-reports/import' | '/v1/reconciliation/run', day: string) =>
      finance().POST(path, { body: { reportDate: day, runDate: day } } as never);
    for (const day of ['2026-10-13', '2026-10-14', '2027-01-01']) {
      const imported = await post('/v1/settlement-reports/import', day);
      expect(imported.error?.error.code).toBe('DAY_NOT_OVER');
      expect(imported.response.status).toBe(422);
      expect((await post('/v1/reconciliation/run', day)).error?.error.code).toBe('DAY_NOT_OVER');
    }
    expect((await post('/v1/settlement-reports/import', '2026-02-30')).error?.error.code).toBe(
      'DAY_INVALID',
    );
    expect((await post('/v1/reconciliation/run', '2026-02-30')).error?.error.code).toBe(
      'DAY_INVALID',
    );
    const yesterday = await post('/v1/settlement-reports/import', '2026-10-12');
    expect(yesterday.data).toMatchObject({ reportDate: '2026-10-12', lineCount: 0 });
  });

  it('adds what the aggregator reported since when a day is imported again (SVC-23)', async () => {
    const first = await fundedHold(h, 100_000n);
    const late = await fundedHold(h, 50_000n);
    const reported = (ref: string, amountPaise: bigint) =>
      line({ type: 'payment', providerRef: ref, amountPaise, feePaise: 2_000n });
    h.provider.reports.set(DAY, [reported(first.providerPaymentRef, 100_000n)]);
    const report = await importDay(DAY);
    expect(report.data).toMatchObject({ lineCount: 1 });

    h.provider.reports.set(DAY, [
      reported(first.providerPaymentRef, 100_000n),
      reported(late.providerPaymentRef, 50_000n),
    ]);
    const again = await importDay(DAY);
    expect(again.data).toMatchObject({ id: report.data?.id, lineCount: 2 });
    // Each line once: the fee of the line already imported is not posted twice.
    expect(await balance(h, 'pa_fees_expense')).toBe(4_000n);
    expect((await importDay(DAY)).data).toMatchObject({ id: report.data?.id, lineCount: 2 });
    expect(await balance(h, 'pa_fees_expense')).toBe(4_000n);
    expect((await runDay(LATER)).data?.breaksFound).toBe(0);
  });

  it('makes one run of a day run twice at once, without doubled breaks (SVC-23)', async () => {
    h.provider.reports.set(DAY, [
      line({ type: 'payment', providerRef: 'pay_ghost', amountPaise: 7_000n }),
    ]);
    await importDay(DAY);
    const [a, b] = await Promise.all([runDay(DAY), runDay(DAY)]);
    expect(a.data?.id).toBe(b.data?.id);
    expect([a.data?.breaksFound, b.data?.breaksFound].sort()).toEqual([0, 1]);
    expect(await breaks()).toHaveLength(1);
    const runs = await finance().GET('/v1/reconciliation/runs');
    expect(runs.data?.runs).toHaveLength(1);
  });

  it('flags a reported amount that differs and an escrow balance that disagrees (I4)', async () => {
    const { providerPaymentRef } = await fundedHold(h, 100_000n);
    h.provider.reports.set(DAY, [
      line({ type: 'payment', providerRef: providerPaymentRef, amountPaise: 99_000n }),
    ]);
    h.provider.escrowBalancePaise = 90_000n;
    await importDay(DAY);
    await runDay(DAY);
    const found = (await breaks()).map((b) => [b.kind, b.amount.amountPaise]).sort();
    expect(found).toEqual([
      ['AMOUNT_DIFFERS', '1000'],
      ['ESCROW_BALANCE', '10000'],
    ]);
  });

  it('matches refunds and payouts the aggregator reports', async () => {
    await activePayee(h);
    const { hold, providerPaymentRef } = await fundedHold(h, 11_800_000n);
    const released = await releaseHold(h, 'svc-projects', hold.id, WORKED);
    const payoutId = released.data?.payouts[0]?.id as string;
    const [payout] = await h.service.db.select().from(payouts).where(eq(payouts.id, payoutId));
    const transferRef = payout?.providerTransferRef as string;
    await h.webhook({ type: 'transfer.settled', payoutId, providerTransferRef: transferRef });
    h.provider.reports.set(DAY, [
      line({ type: 'payment', providerRef: providerPaymentRef, amountPaise: 11_800_000n }),
      line({ type: 'transfer', providerRef: transferRef, amountPaise: 10_560_000n }),
    ]);
    await importDay(DAY);
    expect((await runDay(LATER)).data?.breaksFound).toBe(0);
  });

  it('reports an unavailable aggregator and limits access to Finance', async () => {
    h.provider.failNext('fetchSettlementReport');
    expect((await importDay(DAY)).error?.error.code).toBe('PROVIDER_UNAVAILABLE');
    const support = await h.client('support').POST('/v1/reconciliation/run', {
      body: { runDate: DAY },
    });
    expect(support.response.status).toBe(403);
  });
});

describe('resolving breaks', () => {
  it('explaining an AMOUNT_MISMATCH break unblocks the release', async () => {
    await activePayee(h);
    const { intent } = await openIntent(h, { amountPaise: 11_900_000n, purposeRef: 'ord_7' });
    await h.webhook({
      type: 'payment.captured',
      providerOrderRef: intent.providerOrderRef,
      providerPaymentRef: 'pay_odd',
      amountPaise: '11800000',
    });
    expect((await releaseHold(h, 'svc-projects', intent.holdId, WORKED)).error?.error.code).toBe(
      'AMOUNT_MISMATCH',
    );
    const [mismatch] = await breaks();
    const explained = await finance().PATCH('/v1/reconciliation/breaks/{breakId}', {
      params: { path: { breakId: mismatch?.id as string } },
      body: { action: 'explain', note: 'Customer paid the revised quote by agreement.' },
    });
    expect(explained.data).toMatchObject({ status: 'explained', resolvedBy: expect.any(String) });
    const again = await finance().PATCH('/v1/reconciliation/breaks/{breakId}', {
      params: { path: { breakId: mismatch?.id as string } },
      body: { action: 'explain', note: 'Twice.' },
    });
    expect(again.error?.error.code).toBe('BREAK_NOT_OPEN');
    const released = await releaseHold(h, 'svc-projects', intent.holdId, WORKED);
    expect(released.data?.hold.status).toBe('releasing');
  });

  it('writes off only against an approved write-off entry', async () => {
    h.provider.reports.set(DAY, [
      line({ type: 'adjustment', providerRef: 'adj_1', amountPaise: 500n }),
    ]);
    await importDay(DAY);
    await runDay(DAY);
    const [found] = await breaks();
    const id = found?.id as string;
    const resolve = (entryId?: string) =>
      finance().PATCH('/v1/reconciliation/breaks/{breakId}', {
        params: { path: { breakId: id } },
        body: { action: 'write_off', note: 'Aggregator adjustment, immaterial.', entryId },
      });
    expect((await resolve()).error?.error.code).toBe('WRITE_OFF_ENTRY_REQUIRED');

    const proposed = await finance().POST('/v1/ledger/manual-entries', {
      body: {
        kind: 'write_off',
        description: 'Write off aggregator adjustment adj_1',
        lines: [
          { account: 'write_offs', amountPaise: '500', role: 'write_off' },
          { account: 'platform_bank', amountPaise: '-500', role: 'write_off' },
        ],
      },
    });
    const approved = await h
      .client('finance-2')
      .POST('/v1/ledger/manual-entries/{manualEntryId}/approve', {
        params: { path: { manualEntryId: proposed.data?.id as string } },
      });
    const written = await resolve(approved.data?.entryId as string);
    expect(written.data).toMatchObject({
      status: 'written_off',
      resolutionEntryId: approved.data?.entryId,
    });
    const [row] = await h.service.db
      .select()
      .from(reconciliationBreaks)
      .where(eq(reconciliationBreaks.id, id));
    expect(row?.resolvedBy).toBeTruthy();
  });

  it('writes off one break per entry, for exactly its amount (ops-finance.md F2)', async () => {
    h.provider.reports.set(DAY, [
      line({ type: 'adjustment', providerRef: 'adj_a', amountPaise: 500n }),
      line({ type: 'adjustment', providerRef: 'adj_b', amountPaise: 500n }),
    ]);
    await importDay(DAY);
    await runDay(DAY);
    const [first, second] = await breaks();
    const writeOff = async (paise: number) => {
      const proposed = await finance().POST('/v1/ledger/manual-entries', {
        body: {
          kind: 'write_off',
          description: `Write off ${paise} paise`,
          lines: [
            { account: 'write_offs', amountPaise: String(paise), role: 'write_off' },
            { account: 'platform_bank', amountPaise: String(-paise), role: 'write_off' },
          ],
        },
      });
      const approved = await h
        .client('finance-2')
        .POST('/v1/ledger/manual-entries/{manualEntryId}/approve', {
          params: { path: { manualEntryId: proposed.data?.id as string } },
        });
      return approved.data?.entryId as string;
    };
    const resolve = (breakId: string, entryId: string) =>
      finance().PATCH('/v1/reconciliation/breaks/{breakId}', {
        params: { path: { breakId } },
        body: { action: 'write_off', note: 'Aggregator adjustment, immaterial.', entryId },
      });

    const short = await writeOff(400);
    expect((await resolve(first!.id, short)).error?.error.code).toBe('WRITE_OFF_AMOUNT_MISMATCH');
    const entry = await writeOff(500);
    expect((await resolve(first!.id, entry)).data?.status).toBe('written_off');
    expect((await resolve(second!.id, entry)).error?.error.code).toBe('WRITE_OFF_ENTRY_USED');
  });
});

describe('daily job', () => {
  it("imports and reconciles yesterday's report once, after 06:30 IST", async () => {
    h.clock.set(new Date('2026-10-14T00:30:00.000Z')); // 06:00 IST
    expect(await h.services.reconciliation.dailyIfDue()).toBe(0);
    h.clock.set(new Date('2026-10-14T01:30:00.000Z')); // 07:00 IST
    expect(await runJobsOnce(h.services)).toBeGreaterThanOrEqual(2);
    expect(await h.services.reconciliation.dailyIfDue()).toBe(0);
  });
});
