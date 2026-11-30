// Finance's reads for Ops (docs/design/ops-finance.md §4): disputed holds, refunds awaiting a
// second approver, payouts across holds, reconciliation runs (now audited) and the audit log.
import { auditLog } from '@platform/db-kit';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { activePayee, fundedHold, refundHold, releaseHold, VENDOR, WORKED } from './fixtures';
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

const finance = () => h.client('finance-1');

describe('disputed holds and refunds awaiting approval', () => {
  it('lists disputed holds and the refunds a second person must approve', async () => {
    const { hold } = await fundedHold(h, 3_000n);
    await fundedHold(h, 4_000n);
    await h.client('support').POST('/v1/holds/{holdId}/dispute', {
      params: { path: { holdId: hold.id } },
      body: { disputeRef: 'tkt_9' },
    });
    const disputed = await finance().GET('/v1/holds', { params: { query: { disputed: 'true' } } });
    expect(disputed.data!.holds.map((x) => x.id)).toEqual([hold.id]);
    const calm = await finance().GET('/v1/holds', { params: { query: { disputed: 'false' } } });
    expect(calm.data!.holds).toHaveLength(1);

    const proposed = await refundHold(h, 'finance-1', hold.id, 3_000n);
    const waiting = await finance().GET('/v1/refunds', {
      params: { query: { status: 'awaiting_approval' } },
    });
    expect(waiting.data!.refunds.map((r) => r.id)).toEqual([proposed.data!.id]);
    expect((await h.client('svc-commerce').GET('/v1/refunds')).response.status).toBe(403);
  });

  it('lets Finance refund a hold no one disputes, in one step', async () => {
    const { hold } = await fundedHold(h, 2_000n);
    const res = await refundHold(h, 'finance-1', hold.id, 2_000n);
    expect(res.response.status, JSON.stringify(res.error)).toBe(201);
    expect(res.data!.status).not.toBe('awaiting_approval');
  });
});

describe('payouts across holds', () => {
  it('lists payouts by status and payee', async () => {
    await activePayee(h);
    const { hold } = await fundedHold(h, 11_800_000n);
    const released = await releaseHold(h, 'svc-projects', hold.id, WORKED);
    expect(released.response.status, JSON.stringify(released.error)).toBe(200);
    const all = await finance().GET('/v1/payouts', { params: { query: { payeeRef: VENDOR } } });
    expect(all.data!.payouts).toHaveLength(1);
    const status = all.data!.payouts[0]!.status as 'pending' | 'instructed' | 'settled' | 'failed';
    const same = await finance().GET('/v1/payouts', { params: { query: { status } } });
    expect(same.data!.payouts).toHaveLength(1);
    const failed = await finance().GET('/v1/payouts', {
      params: { query: { status: status === 'failed' ? 'settled' : 'failed' } },
    });
    expect(failed.data!.payouts).toEqual([]);
  });
});

describe('reconciliation runs and the audit log', () => {
  it('lists runs newest first, audits each run, and serves the audit log to audit:read', async () => {
    await finance().POST('/v1/reconciliation/run', { body: { runDate: '2026-10-11' } });
    h.clock.set(new Date(h.clock.now().getTime() + 60_000));
    const second = await finance().POST('/v1/reconciliation/run', {
      body: { runDate: '2026-10-12' },
    });
    const runs = await finance().GET('/v1/reconciliation/runs');
    expect(runs.data!.runs.map((r) => r.runDate)).toEqual(['2026-10-12', '2026-10-11']);

    const audited = await h.service.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.aggregateId, second.data!.id));
    expect(audited).toMatchObject([{ action: 'reconciliation.run', actorType: 'staff' }]);

    const log = await finance().GET('/admin/audit', {
      params: { query: { action: 'reconciliation.' } },
    });
    expect(log.data!.entries).toHaveLength(2);
    expect((await h.client('support').GET('/admin/audit')).response.status).toBe(403);
  });
});
