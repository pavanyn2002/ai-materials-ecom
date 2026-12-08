import { auditLog } from '@platform/db-kit';
import { and, eq } from 'drizzle-orm';
import fc from 'fast-check';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { holds, refunds } from '../src/db/schema';
import { MAX_INSTRUCT_ATTEMPTS } from '../src/holds/refunds';
import { runJobsOnce } from '../src/jobs';
import { trialBalance } from '../src/ledger/journal';
import {
  activePayee,
  balance,
  eventTypes,
  fundedHold,
  openIntent,
  refundHold,
  WORKED,
} from './fixtures';
import { CUSTOMER, PRINCIPALS, startHarness, type Harness } from './harness';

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

const holdRow = async (id: string) =>
  (await h.service.db.select().from(holds).where(eq(holds.id, id)))[0];
const refundRow = async (id: string) =>
  (await h.service.db.select().from(refunds).where(eq(refunds.id, id)))[0];

const processed = (refundId: string, providerRefundRef: string) =>
  h.webhook({ type: 'refund.processed', refundId, providerRefundRef });
const userIdOf = (token: string) => (PRINCIPALS[token] as { userId: string }).userId;

describe('refunds (F6, F7)', () => {
  it('refunds part of a hold, then the rest, and only then marks it refunded', async () => {
    const { hold } = await fundedHold(h, 10_000n);
    const part = await refundHold(h, 'svc-commerce', hold.id, 4_000n);
    expect(part.data).toMatchObject({ status: 'instructed', kind: 'hold' });
    expect(await balance(h, 'customer_holds', CUSTOMER)).toBe(6_000n);
    expect(await balance(h, 'refunds_payable', CUSTOMER)).toBe(4_000n);
    expect((await holdRow(hold.id))?.status).toBe('held');

    const first = await refundRow(part.data?.id as string);
    await processed(first?.id as string, first?.providerRefundRef as string);
    expect(await balance(h, 'refunds_payable', CUSTOMER)).toBe(0n);
    expect(await balance(h, 'funds_at_pa')).toBe(6_000n);

    const rest = await refundHold(h, 'svc-commerce', hold.id, 6_000n);
    expect((await holdRow(hold.id))?.status).toBe('refunding');
    const second = await refundRow(rest.data?.id as string);
    await processed(second?.id as string, second?.providerRefundRef as string);
    expect(await holdRow(hold.id)).toMatchObject({ status: 'refunded', refundedPaise: 10_000n });
    expect(await balance(h, 'funds_at_pa')).toBe(0n);
    expect(await balance(h, 'customer_holds', CUSTOMER)).toBe(0n);

    const refunded = (await eventTypes(h)).filter((t) => t === 'payments.hold.refunded.v1');
    expect(refunded).toHaveLength(2);
  });

  it('refuses more than is held, unfunded holds, and a reused key with a new amount', async () => {
    const { hold } = await fundedHold(h, 1_000n);
    const tooMuch = await refundHold(h, 'svc-commerce', hold.id, 1_001n);
    expect(tooMuch.error?.error.code).toBe('REFUND_EXCEEDS_HOLD');

    const key = crypto.randomUUID();
    const once = await refundHold(h, 'svc-commerce', hold.id, 100n, key);
    const replay = await refundHold(h, 'svc-commerce', hold.id, 100n, key);
    expect(replay.data?.id).toBe(once.data?.id);
    const changed = await refundHold(h, 'svc-commerce', hold.id, 200n, key);
    expect(changed.error?.error.code).toBe('IDEMPOTENCY_MISMATCH');

    const { intent } = await openIntent(h, { purposeRef: 'ord_2' });
    const unfunded = await refundHold(h, 'svc-commerce', intent.holdId, 1n);
    expect(unfunded.error?.error.code).toBe('HOLD_INVALID_TRANSITION');

    const noPermission = await refundHold(h, 'svc-projects', hold.id, 1n);
    expect(noPermission.response.status).toBe(403);
  });

  it('keeps the refund for the sweep when the aggregator is down', async () => {
    const { hold } = await fundedHold(h, 1_000n);
    h.provider.failNext('createRefund');
    const res = await refundHold(h, 'svc-commerce', hold.id, 1_000n);
    expect(res.data?.status).toBe('requested');
    expect(await refundRow(res.data?.id as string)).toMatchObject({ attempts: 1 });
    // F6 is already posted: the customer's money is earmarked for them either way.
    expect(await balance(h, 'refunds_payable', CUSTOMER)).toBe(1_000n);

    expect(await h.services.refunds.instructPending()).toBe(1);
    expect(await refundRow(res.data?.id as string)).toMatchObject({
      status: 'instructed',
      attempts: 2,
      lastError: null,
    });
  });

  it('fails a refund the aggregator never accepts, and holds the money again', async () => {
    const { hold } = await fundedHold(h, 1_000n);
    h.provider.failNext('createRefund', MAX_INSTRUCT_ATTEMPTS);
    const res = await refundHold(h, 'svc-commerce', hold.id, 1_000n);
    const id = res.data?.id as string;
    for (let attempt = 2; attempt < MAX_INSTRUCT_ATTEMPTS; attempt += 1) {
      expect(await h.services.refunds.instructPending()).toBe(0);
    }
    expect(await refundRow(id)).toMatchObject({
      status: 'requested',
      attempts: MAX_INSTRUCT_ATTEMPTS - 1,
    });
    expect(await holdRow(hold.id)).toMatchObject({ status: 'refunding', refundedPaise: 1_000n });

    // The last attempt: failed for good, as if the aggregator had refused it.
    expect(await h.services.refunds.instructPending()).toBe(0);
    expect(await refundRow(id)).toMatchObject({
      status: 'failed',
      failureCode: 'instruct_failed',
      attempts: MAX_INSTRUCT_ATTEMPTS,
    });
    expect(await holdRow(hold.id)).toMatchObject({ status: 'held', refundedPaise: 0n });
    expect(await balance(h, 'customer_holds', CUSTOMER)).toBe(1_000n);
    expect(await balance(h, 'refunds_payable', CUSTOMER)).toBe(0n);
    expect(await eventTypes(h)).toContain('payments.refund.failed.v1');

    // Nothing is left for the sweep, and the money can be refunded afresh.
    const calls = vi.spyOn(h.provider, 'createRefund');
    try {
      expect(await h.services.refunds.instructPending()).toBe(0);
      expect(calls).not.toHaveBeenCalled();
    } finally {
      calls.mockRestore();
    }
    const again = await refundHold(h, 'svc-commerce', hold.id, 1_000n, 'second-ask');
    expect(again.data?.status).toBe('instructed');
  });

  it('asks the aggregator once when a request and the sweep instruct the same refund at once', async () => {
    const { hold } = await fundedHold(h, 1_000n);
    h.provider.failNext('createRefund');
    const res = await refundHold(h, 'svc-commerce', hold.id, 1_000n);
    const id = res.data?.id as string;
    const original = h.provider.createRefund.bind(h.provider);
    const calls = vi
      .spyOn(h.provider, 'createRefund')
      .mockImplementation(async (input: Parameters<typeof original>[0]) => {
        // A slow aggregator: the second instruct starts while the first is still waiting.
        await new Promise((resolve) => setTimeout(resolve, 150));
        return original(input);
      });
    try {
      const both = await Promise.all([
        h.services.refunds.instruct(id),
        h.services.refunds.instruct(id),
      ]);
      expect(calls).toHaveBeenCalledTimes(1);
      expect(both.map((r) => r.id)).toEqual([id, id]);
      expect(await refundRow(id)).toMatchObject({ status: 'instructed', attempts: 2 });
    } finally {
      calls.mockRestore();
    }
  });

  it('reverses F6 and holds the money again when the aggregator fails the refund', async () => {
    const { hold } = await fundedHold(h, 1_000n);
    const res = await refundHold(h, 'svc-commerce', hold.id, 1_000n);
    const row = await refundRow(res.data?.id as string);
    await h.webhook({
      type: 'refund.failed',
      refundId: row?.id,
      providerRefundRef: row?.providerRefundRef as string,
      failureCode: 'account_closed',
    });
    expect(await refundRow(row?.id as string)).toMatchObject({
      status: 'failed',
      failureCode: 'account_closed',
    });
    expect(await holdRow(hold.id)).toMatchObject({ status: 'held', refundedPaise: 0n });
    expect(await balance(h, 'customer_holds', CUSTOMER)).toBe(1_000n);
    expect(await balance(h, 'refunds_payable', CUSTOMER)).toBe(0n);
    expect(await eventTypes(h)).toContain('payments.refund.failed.v1');

    const again = await h.webhook({
      type: 'refund.failed',
      providerRefundRef: row?.providerRefundRef as string,
      failureCode: 'account_closed',
    });
    expect(again.outcome).toBe('processed');
    expect(await balance(h, 'customer_holds', CUSTOMER)).toBe(1_000n);
  });

  it('ends a pending auto-release when the whole hold is refunded, even if the refund then fails', async () => {
    await activePayee(h);
    const { hold } = await fundedHold(h, 11_800_000n);
    await h.client('svc-projects').PATCH('/v1/holds/{holdId}/auto-release', {
      params: { path: { holdId: hold.id } },
      body: {
        autoReleaseAt: new Date(h.clock.now().getTime() + 86_400_000).toISOString(),
        breakdown: WORKED,
      },
    });
    const res = await refundHold(h, 'svc-commerce', hold.id, 11_800_000n);
    expect(await holdRow(hold.id)).toMatchObject({ autoReleaseAt: null, scheduledBreakdown: null });
    const row = await refundRow(res.data?.id as string);
    await h.webhook({
      type: 'refund.failed',
      refundId: row?.id,
      providerRefundRef: row?.providerRefundRef as string,
      failureCode: 'account_closed',
    });
    // The money is held again, and nothing releases it to the payee: Finance decides.
    h.clock.advance(8 * 86_400_000);
    await runJobsOnce(h.services);
    expect(await holdRow(hold.id)).toMatchObject({ status: 'held', autoReleaseAt: null });
  });

  it('ends a pending auto-release on a partial refund too, so a failed one pays the payee nothing', async () => {
    await activePayee(h);
    const { hold } = await fundedHold(h, 11_800_000n);
    await h.client('svc-projects').PATCH('/v1/holds/{holdId}/auto-release', {
      params: { path: { holdId: hold.id } },
      body: {
        autoReleaseAt: new Date(h.clock.now().getTime() + 86_400_000).toISOString(),
        breakdown: WORKED,
      },
    });
    // A dispute settled partly (dispute-settlement.md P4): its breakdown was for the whole hold.
    const res = await refundHold(h, 'svc-commerce', hold.id, 1_800_000n);
    expect(await holdRow(hold.id)).toMatchObject({ autoReleaseAt: null, scheduledBreakdown: null });
    const row = await refundRow(res.data?.id as string);
    await h.webhook({
      type: 'refund.failed',
      refundId: row?.id,
      providerRefundRef: row?.providerRefundRef as string,
      failureCode: 'account_closed',
    });
    h.clock.advance(8 * 86_400_000);
    await runJobsOnce(h.services);
    expect(await holdRow(hold.id)).toMatchObject({ status: 'held', refundedPaise: 0n });
  });

  it('completes a refund whose webhook beats the instruction being recorded', async () => {
    const { hold } = await fundedHold(h, 500n);
    h.provider.failNext('createRefund');
    const res = await refundHold(h, 'svc-commerce', hold.id, 500n);
    await processed(res.data?.id as string, 'rfnd_early');
    expect(await refundRow(res.data?.id as string)).toMatchObject({
      status: 'completed',
      providerRefundRef: 'rfnd_early',
    });
    // The sweep leaves completed refunds alone.
    expect(await h.services.refunds.instructPending()).toBe(0);
    expect((await holdRow(hold.id))?.status).toBe('refunded');
  });

  // Fifteen runs of up to five refund steps, each through the app and the database: on a loaded
  // gate it has taken over the 30 s default, after which vitest moves on while it still runs, and
  // the next test's reset truncates against its open transaction (a 40P01 deadlock).
  it(
    'property: any mix of refunds, completions and failures keeps the hold and books consistent',
    { timeout: 180_000 },
    async () => {
      await fc.assert(
        fc.asyncProperty(
          fc.array(
            fc.record({
              amount: fc.bigInt({ min: 1n, max: 4_000n }),
              outcome: fc.constantFrom('complete', 'fail', 'pending'),
            }),
            { minLength: 1, maxLength: 5 },
          ),
          async (steps) => {
            await h.reset();
            const { hold } = await fundedHold(h, 10_000n);
            let live = 0n;
            let completed = 0n;
            for (const step of steps) {
              const res = await refundHold(h, 'svc-commerce', hold.id, step.amount);
              if (!res.data) continue; // over the remaining amount, or the hold is refunding
              const row = await refundRow(res.data.id);
              const ref = row?.providerRefundRef as string;
              if (step.outcome === 'complete') {
                await processed(res.data.id, ref);
                completed += step.amount;
              }
              if (step.outcome === 'fail') {
                await h.webhook({
                  type: 'refund.failed',
                  refundId: res.data.id,
                  providerRefundRef: ref,
                  failureCode: 'x',
                });
              }
              if (step.outcome !== 'fail') live += step.amount;
            }
            const after = await holdRow(hold.id);
            const holdsBalance = await balance(h, 'customer_holds', CUSTOMER);
            return (
              after?.refundedPaise === live &&
              holdsBalance === 10_000n - live &&
              (await balance(h, 'funds_at_pa')) === 10_000n - completed &&
              (await trialBalance(h.service.db)) === 0n
            );
          },
        ),
        { numRuns: 15 },
      );
    },
  );
});

describe('disputes', () => {
  it('blocks ordinary refunds and needs Finance plus a second approver', async () => {
    const { hold } = await fundedHold(h, 3_000n);
    const disputed = await h.client('support').POST('/v1/holds/{holdId}/dispute', {
      params: { path: { holdId: hold.id } },
      body: { disputeRef: 'tkt_1' },
    });
    expect(disputed.data).toMatchObject({ disputed: true, disputeRef: 'tkt_1' });

    const ordinary = await refundHold(h, 'svc-commerce', hold.id, 3_000n);
    expect(ordinary.error?.error.code).toBe('HOLD_DISPUTED');

    const proposed = await refundHold(h, 'finance-1', hold.id, 3_000n);
    expect(proposed.data?.status).toBe('awaiting_approval');
    expect(await balance(h, 'refunds_payable', CUSTOMER)).toBe(0n);
    const refundId = proposed.data?.id as string;

    const self = await h.client('finance-1').POST('/v1/refunds/{refundId}/approve', {
      params: { path: { refundId } },
    });
    expect(self.error?.error.code).toBe('MAKER_CHECKER');

    const approved = await h.client('finance-2').POST('/v1/refunds/{refundId}/approve', {
      params: { path: { refundId } },
    });
    expect(approved.data).toMatchObject({ status: 'instructed', approvedBy: expect.any(String) });
    expect(await balance(h, 'refunds_payable', CUSTOMER)).toBe(3_000n);
    expect((await holdRow(hold.id))?.status).toBe('refunding');

    const twice = await h.client('finance-2').POST('/v1/refunds/{refundId}/approve', {
      params: { path: { refundId } },
    });
    expect(twice.error?.error.code).toBe('NOT_PENDING');
  });

  it('returns a rejected refund to the hold, and clearing the dispute restores ordinary refunds', async () => {
    const { hold } = await fundedHold(h, 3_000n);
    const support = h.client('support');
    await support.POST('/v1/holds/{holdId}/dispute', {
      params: { path: { holdId: hold.id } },
      body: { disputeRef: 'tkt_2' },
    });
    const again = await support.POST('/v1/holds/{holdId}/dispute', {
      params: { path: { holdId: hold.id } },
      body: { disputeRef: 'tkt_2' },
    });
    expect(again.data?.disputed).toBe(true);

    const proposed = await refundHold(h, 'finance-1', hold.id, 1_000n);
    const rejected = await h.client('finance-2').POST('/v1/refunds/{refundId}/reject', {
      params: { path: { refundId: proposed.data?.id as string } },
      body: { note: 'Vendor delivered; dispute unfounded' },
    });
    expect(rejected.data?.status).toBe('rejected');
    expect((await holdRow(hold.id))?.refundedPaise).toBe(0n);

    const cleared = await h.client('finance-1').DELETE('/v1/holds/{holdId}/dispute', {
      params: { path: { holdId: hold.id } },
      body: { disputeRef: 'tkt_2' },
    });
    expect(cleared.data).toMatchObject({ disputed: false, disputeRef: null });
    const ordinary = await refundHold(h, 'svc-commerce', hold.id, 1_000n);
    expect(ordinary.data?.status).toBe('instructed');
  });

  it('lets Support raise a dispute but not clear it; Finance clears it', async () => {
    const { hold } = await fundedHold(h, 3_000n);
    await h.client('support').POST('/v1/holds/{holdId}/dispute', {
      params: { path: { holdId: hold.id } },
      body: { disputeRef: 'tkt_4' },
    });
    const bySupport = await h.client('support').DELETE('/v1/holds/{holdId}/dispute', {
      params: { path: { holdId: hold.id } },
      body: { disputeRef: 'tkt_4' },
    });
    expect(bySupport.response.status).toBe(403);
    expect((await holdRow(hold.id))?.disputed).toBe(true);

    const read = await h.client('finance-1').GET('/v1/holds/{holdId}', {
      params: { path: { holdId: hold.id } },
    });
    expect(read.data?.disputes).toEqual([
      { disputeRef: 'tkt_4', openedBy: userIdOf('support'), openedAt: expect.any(String) },
    ]);
    const byFinance = await h.client('finance-1').DELETE('/v1/holds/{holdId}/dispute', {
      params: { path: { holdId: hold.id } },
      body: { disputeRef: 'tkt_4' },
    });
    expect(byFinance.data).toMatchObject({ disputed: false, disputeRef: null });
    const [audited] = await h.service.db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.aggregateId, hold.id), eq(auditLog.action, 'hold.dispute_cleared')));
    expect(audited).toMatchObject({ actorId: userIdOf('finance-1') });
  });

  it('lets a service clear only the disputes it raised: another party’s keeps the hold frozen', async () => {
    const { hold } = await fundedHold(h, 3_000n);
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
    await dispute('svc-commerce', 'ord_1');
    await dispute('support', 'tkt_5');
    // The same reference from someone else is their own dispute, not Commerce's.
    await dispute('svc-projects', 'ord_1');

    const own = await clear('svc-commerce', 'ord_1');
    expect(own.data).toMatchObject({ disputed: true });
    const others = await clear('svc-commerce', 'tkt_5');
    expect(others.data).toMatchObject({ disputed: true });
    expect((await clear('svc-vendor-network', 'ord_1')).response.status).toBe(403);
    expect((await refundHold(h, 'svc-commerce', hold.id, 1_000n)).error?.error.code).toBe(
      'HOLD_DISPUTED',
    );

    await clear('svc-projects', 'ord_1');
    const last = await clear('finance-1', 'tkt_5');
    expect(last.data).toMatchObject({ disputed: false, disputeRef: null });
  });

  it('only disputes funded holds, and only callers with the permission may', async () => {
    const { intent } = await openIntent(h);
    const unfunded = await h.client('support').POST('/v1/holds/{holdId}/dispute', {
      params: { path: { holdId: intent.holdId } },
      body: { disputeRef: 'tkt_3' },
    });
    expect(unfunded.error?.error.code).toBe('HOLD_INVALID_TRANSITION');
    const asCustomer = await h.client('customer').POST('/v1/holds/{holdId}/dispute', {
      params: { path: { holdId: intent.holdId } },
      body: { disputeRef: 'tkt_3' },
    });
    expect(asCustomer.response.status).toBe(403);
    const cleared = await h.client('finance-1').DELETE('/v1/holds/{holdId}/dispute', {
      params: { path: { holdId: intent.holdId } },
      body: { disputeRef: 'tkt_3' },
    });
    expect(cleared.data?.disputed).toBe(false);
  });
});
