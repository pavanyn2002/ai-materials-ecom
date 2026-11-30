import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { holds, journalEntries, payouts, reconciliationBreaks, refunds } from '../src/db/schema';
import { runJobsOnce } from '../src/jobs';
import { trialBalance } from '../src/ledger/journal';
import {
  activePayee,
  balance,
  eventTypes,
  fundedHold,
  kyc,
  openIntent,
  refundHold,
  releaseHold,
  retryPayout,
  VENDOR,
  VENDOR_9_5,
  WORKED,
  type ReleaseBody,
} from './fixtures';
import { CUSTOMER, startHarness, type Harness } from './harness';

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

const DAY = 24 * 60 * 60_000;
const holdRow = async (id: string) =>
  (await h.service.db.select().from(holds).where(eq(holds.id, id)))[0];
const payoutRow = async (id: string) =>
  (await h.service.db.select().from(payouts).where(eq(payouts.id, id)))[0];

const settled = (payoutId: string, providerTransferRef: string) =>
  h.webhook({ type: 'transfer.settled', payoutId, providerTransferRef });

describe('release (F2, F3) and payout (F4)', () => {
  it('releases the worked example, pays the vendor ₹1,05,600 and closes the hold', async () => {
    await activePayee(h);
    const { hold } = await fundedHold(h, 11_800_000n);
    const res = await releaseHold(h, 'svc-projects', hold.id, WORKED);
    expect(res.data?.hold.status).toBe('releasing');
    const payout = res.data?.payouts[0];
    expect(payout).toMatchObject({ status: 'instructed', amount: { amountPaise: '10560000' } });

    expect(await balance(h, 'customer_holds', CUSTOMER)).toBe(0n);
    expect(await balance(h, 'vendor_payable', VENDOR)).toBe(10_560_000n);
    expect(await balance(h, 'tds_194o_payable', VENDOR)).toBe(10_000n);
    expect(await balance(h, 'gst_tcs_igst_payable', VENDOR)).toBe(50_000n);
    expect(await balance(h, 'commission_revenue', VENDOR)).toBe(1_000_000n);
    expect(await balance(h, 'gst_output_fees_payable')).toBe(180_000n);

    const row = await payoutRow(payout?.id as string);
    await settled(row?.id as string, row?.providerTransferRef as string);
    expect(await payoutRow(row?.id as string)).toMatchObject({ status: 'settled' });
    expect(await holdRow(hold.id)).toMatchObject({ status: 'released' });
    expect(await balance(h, 'vendor_payable', VENDOR)).toBe(0n);
    // What stays at the aggregator is {Brand}'s share and the tax to remit.
    expect(await balance(h, 'funds_at_pa')).toBe(1_240_000n);

    const tax = await h.client('finance-1').GET('/v1/parties/{partyRef}/tax-summary', {
      params: { path: { partyRef: VENDOR }, query: {} },
    });
    expect(tax.data).toMatchObject({
      financialYear: '2026-27',
      gross: { amountPaise: '11800000' },
      tds: { amountPaise: '10000' },
      tcs: { amountPaise: '50000' },
    });
    expect(await eventTypes(h)).toEqual(
      expect.arrayContaining([
        'payments.submerchant.activated.v1',
        'payments.hold.released.v1',
        'payments.payout.settled.v1',
      ]),
    );
  });

  it('posts F3 with s.9(5) GST for an unregistered vendor', async () => {
    await activePayee(h, VENDOR_9_5, 'unregistered');
    const { hold } = await fundedHold(h, 1_180_000n);
    const res = await releaseHold(h, 'svc-projects', hold.id, {
      payeeRef: VENDOR_9_5,
      payeeKind: 'vendor',
      gstClassification: 'unregistered',
      supplyPaise: '1000000',
      gst95Paise: '180000',
      commissionPaise: '100000',
      commissionGstPaise: '18000',
      tdsPaise: '1000',
    });
    expect(res.data?.payouts[0]?.amount.amountPaise).toBe('881000');
    expect(await balance(h, 'gst_output_9_5_payable')).toBe(180_000n);
    const [entry] = await h.service.db
      .select()
      .from(journalEntries)
      .where(eq(journalEntries.idempotencyKey, `release:${hold.id}`));
    expect(entry?.kind).toBe('release_9_5');
  });

  it('replays the same release and refuses a different breakdown', async () => {
    await activePayee(h);
    const { hold } = await fundedHold(h, 11_800_000n);
    const first = await releaseHold(h, 'svc-projects', hold.id, WORKED);
    const again = await releaseHold(h, 'svc-projects', hold.id, WORKED);
    expect(again.data?.payouts[0]?.id).toBe(first.data?.payouts[0]?.id);
    const changed = await releaseHold(h, 'svc-projects', hold.id, {
      ...WORKED,
      tdsPaise: '20000',
    });
    expect(changed.error?.error.code).toBe('ALREADY_RELEASED');
    // A hold's payouts can be read back (Projects and Finance follow them to settlement).
    const listed = await h.client('svc-projects').GET('/v1/holds/{holdId}/payouts', {
      params: { path: { holdId: hold.id } },
    });
    expect(listed.data?.payouts.map((p) => p.id)).toEqual([first.data?.payouts[0]?.id]);
    expect(
      (
        await h.client().GET('/v1/holds/{holdId}/payouts', {
          params: { path: { holdId: hold.id } },
        })
      ).response.status,
    ).toBe(401);
  });

  it('refuses while disputed, mismatched, refunding, unpayable or unpermitted', async () => {
    const code = async (holdId: string, token = 'svc-projects', body: ReleaseBody = WORKED) =>
      (await releaseHold(h, token, holdId, body)).error?.error.code;

    const { hold } = await fundedHold(h, 11_800_000n);
    expect(await code(hold.id)).toBe('SUBMERCHANT_NOT_ACTIVE');
    await activePayee(h);
    expect((await releaseHold(h, 'svc-commerce', hold.id, WORKED)).response.status).toBe(403);
    // No staff route pays a hold out, Finance included (R1-52).
    expect((await releaseHold(h, 'finance-1', hold.id, WORKED)).response.status).toBe(403);
    expect(await code(hold.id, 'svc-projects', { ...WORKED, supplyPaise: '11799999' })).toBe(
      'BREAKDOWN_SUM_MISMATCH',
    );

    await h.client('support').POST('/v1/holds/{holdId}/dispute', {
      params: { path: { holdId: hold.id } },
      body: { disputeRef: 'tkt_1' },
    });
    expect(await code(hold.id)).toBe('HOLD_DISPUTED');

    const refunding = await fundedHold(h, 11_800_000n);
    await refundHold(h, 'svc-commerce', refunding.hold.id, 100_000n);
    expect(await code(refunding.hold.id)).toBe('REFUND_IN_PROGRESS');

    const { intent } = await openIntent(h, { amountPaise: 11_800_000n, purposeRef: 'ord_9' });
    await h.webhook({
      type: 'payment.captured',
      providerOrderRef: intent.providerOrderRef,
      providerPaymentRef: 'pay_short',
      amountPaise: '11000000',
    });
    expect(await code(intent.holdId, 'svc-projects', { ...WORKED, supplyPaise: '11000000' })).toBe(
      'AMOUNT_MISMATCH',
    );
  });

  it('pays only the payee the auto-release was scheduled for', async () => {
    await activePayee(h);
    await activePayee(h, VENDOR_9_5, 'unregistered');
    const { hold } = await fundedHold(h, 11_800_000n);
    const scheduled = await h.client('svc-projects').PATCH('/v1/holds/{holdId}/auto-release', {
      params: { path: { holdId: hold.id } },
      body: {
        autoReleaseAt: new Date(h.clock.now().getTime() + DAY).toISOString(),
        breakdown: WORKED,
      },
    });
    expect(scheduled.response.status, JSON.stringify(scheduled.error)).toBe(200);
    const elsewhere: ReleaseBody = {
      payeeRef: VENDOR_9_5,
      payeeKind: 'vendor',
      gstClassification: 'unregistered',
      supplyPaise: '10000000',
      gst95Paise: '1800000',
      commissionPaise: '1000000',
      commissionGstPaise: '180000',
      tdsPaise: '10000',
    };
    const released = await releaseHold(h, 'svc-projects', hold.id, elsewhere);
    expect(released.error?.error.code).toBe('PAYEE_MISMATCH');
    const rescheduled = await h.client('svc-projects').PATCH('/v1/holds/{holdId}/auto-release', {
      params: { path: { holdId: hold.id } },
      body: { autoReleaseAt: h.clock.now().toISOString(), breakdown: elsewhere },
    });
    expect(rescheduled.error?.error.code).toBe('PAYEE_MISMATCH');
    expect((await releaseHold(h, 'svc-projects', hold.id, WORKED)).data?.hold.status).toBe(
      'releasing',
    );
  });

  it('releases only what is left after a completed partial refund', async () => {
    await activePayee(h);
    const { hold } = await fundedHold(h, 11_900_000n);
    const part = await refundHold(h, 'svc-commerce', hold.id, 100_000n);
    const [refund] = await h.service.db
      .select()
      .from(refunds)
      .where(eq(refunds.id, part.data?.id as string));
    await h.webhook({
      type: 'refund.processed',
      refundId: refund?.id,
      providerRefundRef: refund?.providerRefundRef as string,
    });
    const res = await releaseHold(h, 'svc-projects', hold.id, WORKED);
    expect(res.data?.hold.status).toBe('releasing');
    expect(await balance(h, 'customer_holds', CUSTOMER)).toBe(0n);
  });

  it('applies the 194-O exemption only below ₹5 lakh for the year', async () => {
    await activePayee(h);
    const exempt = (supplyPaise: string) => ({
      payeeRef: VENDOR,
      payeeKind: 'vendor' as const,
      gstClassification: 'registered' as const,
      supplyPaise,
      supplyTaxablePaise: supplyPaise,
      tdsExemptReason: 'below_5_lakh_individual' as const,
    });
    const first = await fundedHold(h, 40_000_000n);
    const ok = await releaseHold(h, 'svc-projects', first.hold.id, exempt('40000000'));
    expect(ok.data?.hold.status).toBe('releasing');
    const second = await fundedHold(h, 20_000_000n);
    const over = await releaseHold(h, 'svc-projects', second.hold.id, exempt('20000000'));
    expect(over.error?.error.code).toBe('TDS_EXEMPTION_NOT_APPLICABLE');
  });
});

describe('payout failures and retries', () => {
  it('fails after three refused instructions, then Finance retries under a new key', async () => {
    await activePayee(h);
    const { hold } = await fundedHold(h, 11_800_000n);
    h.provider.failNext('createTransfer', 3);
    const res = await releaseHold(h, 'svc-projects', hold.id, WORKED);
    const id = res.data?.payouts[0]?.id as string;
    expect(res.data?.payouts[0]).toMatchObject({ status: 'pending', attempts: 1 });

    await runJobsOnce(h.services);
    await runJobsOnce(h.services);
    expect(await payoutRow(id)).toMatchObject({ status: 'failed', failureCode: 'instruct_failed' });
    expect(await eventTypes(h)).toContain('payments.payout.failed.v1');
    expect(await balance(h, 'vendor_payable', VENDOR)).toBe(10_560_000n);
    expect((await holdRow(hold.id))?.status).toBe('releasing');

    const notAllowed = await h.client('support').POST('/v1/payouts/{payoutId}/retry', {
      params: { path: { payoutId: id } },
    });
    expect(notAllowed.response.status).toBe(403);
    const retried = await retryPayout(h, id);
    expect(retried.data).toMatchObject({ status: 'instructed', retries: 1, attempts: 1 });
    const again = await h.client('finance-1').POST('/v1/payouts/{payoutId}/retry', {
      params: { path: { payoutId: id } },
    });
    expect(again.error?.error.code).toBe('PAYOUT_NOT_FAILED');
  });

  it('ignores a late failure for a replaced transfer and settles the new one', async () => {
    await activePayee(h);
    const { hold } = await fundedHold(h, 11_800_000n);
    const res = await releaseHold(h, 'svc-projects', hold.id, WORKED);
    const id = res.data?.payouts[0]?.id as string;
    const oldRef = (await payoutRow(id))?.providerTransferRef as string;
    await h.webhook({ type: 'transfer.failed', providerTransferRef: oldRef, failureCode: 'acct' });
    expect(await payoutRow(id)).toMatchObject({ status: 'failed', failureCode: 'acct' });

    await retryPayout(h, id);
    const newRef = (await payoutRow(id))?.providerTransferRef as string;
    expect(newRef).not.toBe(oldRef);
    await h.webhook({
      type: 'transfer.failed',
      payoutId: id,
      providerTransferRef: oldRef,
      failureCode: 'acct',
    });
    expect((await payoutRow(id))?.status).toBe('instructed');
    await settled(id, newRef);
    expect((await holdRow(hold.id))?.status).toBe('released');
  });

  it('asks the aggregator once when a release and the sweep instruct the same payout at once', async () => {
    await activePayee(h);
    const { hold } = await fundedHold(h, 11_800_000n);
    h.provider.failNext('createTransfer');
    const res = await releaseHold(h, 'svc-projects', hold.id, WORKED);
    const id = res.data?.payouts[0]?.id as string;
    const original = h.provider.createTransfer.bind(h.provider);
    const calls = vi
      .spyOn(h.provider, 'createTransfer')
      .mockImplementation(async (input: Parameters<typeof original>[0]) => {
        // A slow aggregator: the second instruct starts while the first is still waiting.
        await new Promise((resolve) => setTimeout(resolve, 150));
        return original(input);
      });
    try {
      await Promise.all([h.services.payouts.instruct(id), h.services.payouts.instruct(id)]);
      expect(calls).toHaveBeenCalledTimes(1);
      expect(await payoutRow(id)).toMatchObject({ status: 'instructed', attempts: 2 });
    } finally {
      calls.mockRestore();
    }
  });

  it('reuses a transfer that landed though its answer timed out, when Finance retries', async () => {
    await activePayee(h);
    const { hold } = await fundedHold(h, 11_800_000n);
    // The first transfer is made, but every answer is lost: the payout fails after three tries.
    h.provider.loseAnswerNext('createTransfer', 3);
    const res = await releaseHold(h, 'svc-projects', hold.id, WORKED);
    const id = res.data?.payouts[0]?.id as string;
    await runJobsOnce(h.services);
    await runJobsOnce(h.services);
    expect(await payoutRow(id)).toMatchObject({ status: 'failed', failureCode: 'instruct_failed' });
    const transfersOf = () => [...h.provider.transfers].filter(([, t]) => t.payoutId === id);
    expect(transfersOf()).toHaveLength(1);

    const retried = await retryPayout(h, id);
    expect(retried.data).toMatchObject({ status: 'instructed', retries: 1 });
    expect(transfersOf()).toHaveLength(1);
    expect(retried.data?.providerTransferRef).toBe(transfersOf()[0]?.[0]);
  });

  it('opens a break when a second transfer settles for a payout already paid', async () => {
    await activePayee(h);
    const { hold } = await fundedHold(h, 11_800_000n);
    const res = await releaseHold(h, 'svc-projects', hold.id, WORKED);
    const id = res.data?.payouts[0]?.id as string;
    const row = await payoutRow(id);
    await settled(id, row?.providerTransferRef as string);
    expect((await settled(id, 'trf_second')).outcome).toBe('processed');
    expect((await settled(id, 'trf_second')).outcome).toBe('processed');
    const breaks = await h.service.db
      .select()
      .from(reconciliationBreaks)
      .where(eq(reconciliationBreaks.providerRef, 'trf_second'));
    expect(breaks).toMatchObject([
      { kind: 'MISSING_IN_LEDGER', status: 'open', holdId: hold.id, amountPaise: 10_560_000n },
    ]);
    expect(await payoutRow(id)).toMatchObject({
      status: 'settled',
      providerTransferRef: row?.providerTransferRef,
    });

    // The next run tells Finance, as for every break, and only once.
    h.clock.advance(DAY);
    const runDay = () =>
      h.client('finance-1').POST('/v1/reconciliation/run', { body: { runDate: '2026-10-13' } });
    const run = await runDay();
    expect(run.data?.breaksFound).toBe(1);
    const [announced] = await h.service.db
      .select()
      .from(reconciliationBreaks)
      .where(eq(reconciliationBreaks.providerRef, 'trf_second'));
    expect(announced?.runId).toBe(run.data?.id);
    expect((await runDay()).data?.breaksFound).toBe(0);
    const found = (await eventTypes(h)).filter(
      (t) => t === 'payments.reconciliation.break_found.v1',
    );
    expect(found).toHaveLength(1);
  });

  it('parks a settlement for a transfer it has not recorded yet', async () => {
    const parked = await h.webhook({ type: 'transfer.settled', providerTransferRef: 'trf_x' });
    expect(parked.outcome).toBe('parked');
  });
});

describe('auto-release', () => {
  const schedule = (holdId: string, at: Date, breakdown: ReleaseBody = WORKED) =>
    h.client('svc-projects').PATCH('/v1/holds/{holdId}/auto-release', {
      params: { path: { holdId } },
      body: { autoReleaseAt: at.toISOString(), breakdown },
    });

  it('releases when due, unless a dispute arrives first', async () => {
    await activePayee(h);
    const due = await fundedHold(h, 11_800_000n);
    const disputed = await fundedHold(h, 11_800_000n);
    const at = new Date(h.clock.now().getTime() + 7 * DAY);
    expect((await schedule(due.hold.id, at)).data?.autoReleaseAt).toBe(at.toISOString());
    await schedule(disputed.hold.id, at);
    await h.client('support').POST('/v1/holds/{holdId}/dispute', {
      params: { path: { holdId: disputed.hold.id } },
      body: { disputeRef: 'tkt_2' },
    });

    await runJobsOnce(h.services);
    expect((await holdRow(due.hold.id))?.status).toBe('held');
    h.clock.advance(7 * DAY);
    await runJobsOnce(h.services);
    expect((await holdRow(due.hold.id))?.status).toBe('releasing');
    expect(await holdRow(disputed.hold.id)).toMatchObject({
      status: 'held',
      autoReleaseError: null,
    });
  });

  it('stays frozen while any party’s dispute is open, whoever else clears theirs', async () => {
    await activePayee(h);
    const { hold } = await fundedHold(h, 11_800_000n);
    const dispute = (token: string, disputeRef: string) =>
      h.client(token).POST('/v1/holds/{holdId}/dispute', {
        params: { path: { holdId: hold.id } },
        body: { disputeRef },
      });
    const clear = (token: string, disputeRef: string) =>
      h.client(token).DELETE('/v1/holds/{holdId}/dispute', {
        params: { path: { holdId: hold.id } },
        body: { disputeRef },
      });
    await schedule(hold.id, new Date(h.clock.now().getTime() + 7 * DAY));
    // The customer raised an issue on the milestone: Projects froze the hold.
    await dispute('svc-projects', 'pms_1');
    expect((await clear('support', 'pms_1')).response.status).toBe(403);
    // Ops froze it as well; Commerce clearing that reference changes nothing.
    await dispute('support', 'tkt_8');
    expect((await clear('svc-commerce', 'tkt_8')).data?.disputed).toBe(true);

    h.clock.advance(7 * DAY);
    await runJobsOnce(h.services);
    expect(await holdRow(hold.id)).toMatchObject({ status: 'held', autoReleaseError: null });
    expect((await releaseHold(h, 'svc-projects', hold.id, WORKED)).error?.error.code).toBe(
      'HOLD_DISPUTED',
    );

    // Ops resolved the issue: Projects clears its own, and Ops' freeze still holds the money.
    await clear('svc-projects', 'pms_1');
    await runJobsOnce(h.services);
    expect((await holdRow(hold.id))?.status).toBe('held');
    await clear('finance-1', 'tkt_8');
    await runJobsOnce(h.services);
    expect((await holdRow(hold.id))?.status).toBe('releasing');
  });

  it('releases with the breakdown it finds under the hold lock, not one read before (SVC-23)', async () => {
    await activePayee(h);
    const { hold } = await fundedHold(h, 11_800_000n);
    // Pays the vendor ₹1,04,420 instead of ₹1,05,600.
    const corrected = { ...WORKED, commissionPaise: '1100000', commissionGstPaise: '198000' };
    await schedule(hold.id, h.clock.now(), corrected);
    const correctedWire = (await holdRow(hold.id))?.scheduledBreakdown;
    await schedule(hold.id, h.clock.now());

    const other = await h.service.pool.connect();
    try {
      await other.query('begin');
      await other.query('select 1 from holds where id = $1 for update', [hold.id]);
      const job = h.services.releases.releaseDue();
      // Wait until the job is queued behind the lock, then reschedule as Projects would.
      for (let i = 0; i < 100; i += 1) {
        const waiting = await h.service.pool.query<{ n: number }>(
          'select count(*)::int as n from pg_locks where not granted',
        );
        if ((waiting.rows[0]?.n ?? 0) > 0) break;
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      await other.query('update holds set scheduled_breakdown = $1 where id = $2', [
        JSON.stringify(correctedWire),
        hold.id,
      ]);
      await other.query('commit');
      expect(await job).toBe(1);
    } finally {
      other.release();
    }
    const [payout] = await h.service.db.select().from(payouts).where(eq(payouts.holdId, hold.id));
    expect(payout?.amountPaise).toBe(10_442_000n);
  });

  it('refuses a bad breakdown up front and parks one that goes bad later', async () => {
    const accountRef = await activePayee(h);
    const { hold } = await fundedHold(h, 11_800_000n);
    const at = new Date(h.clock.now().getTime() + DAY);
    const bad = await schedule(hold.id, at, {
      ...WORKED,
      supplyPaise: '1',
      supplyTaxablePaise: '1',
    });
    expect(bad.error?.error.code).toBe('BREAKDOWN_SUM_MISMATCH');

    await schedule(hold.id, at);
    await h.webhook({
      type: 'submerchant.updated',
      providerAccountRef: accountRef,
      status: 'suspended',
    });
    h.clock.advance(DAY);
    await runJobsOnce(h.services);
    expect((await holdRow(hold.id))?.autoReleaseError).toMatch(/^SUBMERCHANT_NOT_ACTIVE/);

    await h.webhook({
      type: 'submerchant.updated',
      providerAccountRef: accountRef,
      status: 'activated',
    });
    expect((await schedule(hold.id, h.clock.now())).data?.autoReleaseError).toBeNull();
    await runJobsOnce(h.services);
    expect((await holdRow(hold.id))?.status).toBe('releasing');
  });
});

describe('sub-merchants', () => {
  const onboard = (body: ReturnType<typeof kyc>) =>
    h.client('svc-vendor-network').POST('/v1/sub-merchants', { body });

  it('onboards once, keeps only the last four digits, and refuses changed details', async () => {
    const first = await onboard(kyc(VENDOR, 'registered'));
    expect(first.data).toMatchObject({ status: 'created', bankLast4: '6789' });
    expect(JSON.stringify(first.data)).not.toContain('000123456789');
    expect(h.provider.accounts.get(VENDOR)?.kyc.pan).toBe('ABCDE1234F');

    const replay = await onboard(kyc(VENDOR, 'registered'));
    expect(replay.response.status).toBe(201);
    const changed = await onboard({ ...kyc(VENDOR, 'registered'), legalName: 'Other Name' });
    expect(changed.error?.error.code).toBe('SUBMERCHANT_EXISTS');

    const read = await h.client('finance-1').GET('/v1/sub-merchants/{partyRef}', {
      params: { path: { partyRef: VENDOR } },
    });
    expect(read.data?.gstin).toBe('29ABCDE1234F1Z5');
  });

  it('validates GST details and reports an unavailable aggregator', async () => {
    const noGstin = await onboard({
      ...kyc(VENDOR, 'unregistered'),
      gstClassification: 'registered',
    });
    expect(noGstin.response.status).toBe(400);
    h.provider.failNext('onboardSubMerchant');
    const down = await onboard(kyc(VENDOR, 'registered'));
    expect(down.error?.error.code).toBe('PROVIDER_UNAVAILABLE');
    const missing = await h.client('finance-1').GET('/v1/sub-merchants/{partyRef}', {
      params: { path: { partyRef: VENDOR } },
    });
    expect(missing.response.status).toBe(404);
  });
});
