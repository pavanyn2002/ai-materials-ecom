// Retrying a failed payout sends money again, so it takes two Finance people (SVC-8): one asks,
// a different one approves, as for refunds of disputed holds (payments-ledger.md §11).
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { auditLog, payouts } from '../src/db/schema';
import { trialBalance } from '../src/ledger/journal';
import { activePayee, fundedHold, releaseHold, VENDOR, WORKED } from './fixtures';
import { PRINCIPALS, startHarness, type Harness } from './harness';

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

const at = (payoutId: string) => ({ params: { path: { payoutId } } });
const ask = (token: string, id: string) =>
  h.client(token).POST('/v1/payouts/{payoutId}/retry', at(id));
const approve = (token: string, id: string) =>
  h.client(token).POST('/v1/payouts/{payoutId}/retry/approve', at(id));
const reject = (token: string, id: string, note = 'The bank details are still wrong.') =>
  h.client(token).POST('/v1/payouts/{payoutId}/retry/reject', { ...at(id), body: { note } });
const payoutRow = async (id: string) =>
  (await h.service.db.select().from(payouts).where(eq(payouts.id, id)))[0];
const FIN1 = (PRINCIPALS['finance-1'] as { userId: string }).userId;
const FIN2 = (PRINCIPALS['finance-2'] as { userId: string }).userId;

/** A released hold whose transfer the bank refused. */
async function failedPayout() {
  await activePayee(h);
  const { hold } = await fundedHold(h, 11_800_000n);
  const released = await releaseHold(h, 'svc-projects', hold.id, WORKED);
  const id = released.data?.payouts[0]?.id as string;
  const ref = (await payoutRow(id))?.providerTransferRef as string;
  await h.webhook({ type: 'transfer.failed', providerTransferRef: ref, failureCode: 'acct' });
  expect(await payoutRow(id)).toMatchObject({ status: 'failed' });
  return id;
}

describe('payout retries (SVC-8)', () => {
  it('wait for a second Finance person, who sends the payout again', async () => {
    const id = await failedPayout();
    const asked = await ask('finance-1', id);
    expect(asked.data).toMatchObject({
      status: 'failed',
      retries: 0,
      retryRequestedBy: FIN1,
      retryRequestedAt: expect.any(String),
    });
    // Asking is not sending.
    expect(await payoutRow(id)).toMatchObject({ status: 'failed', retries: 0 });
    expect((await ask('finance-1', id)).data?.retryRequestedBy).toBe(FIN1);
    expect((await ask('finance-2', id)).error?.error.code).toBe('RETRY_REQUESTED');

    expect((await approve('finance-1', id)).error?.error.code).toBe('MAKER_CHECKER');
    expect((await approve('support', id)).response.status).toBe(403);
    const approved = await approve('finance-2', id);
    expect(approved.data).toMatchObject({
      status: 'instructed',
      retries: 1,
      attempts: 1,
      retryRequestedBy: null,
    });
    expect((await approve('finance-2', id)).error?.error.code).toBe('PAYOUT_NOT_FAILED');

    const trail = await h.service.db
      .select({ action: auditLog.action, actor: auditLog.actorId, after: auditLog.after })
      .from(auditLog)
      .where(eq(auditLog.aggregateId, id));
    expect(trail).toEqual(
      expect.arrayContaining([
        { action: 'payout.retry_requested', actor: FIN1, after: null },
        { action: 'payout.retried', actor: FIN2, after: { requestedBy: FIN1 } },
      ]),
    );
  });

  it('can be declined, by anyone in Finance, and asked for again', async () => {
    const id = await failedPayout();
    expect((await approve('finance-2', id)).error?.error.code).toBe('RETRY_NOT_REQUESTED');
    expect((await reject('finance-2', id)).error?.error.code).toBe('RETRY_NOT_REQUESTED');
    await ask('finance-1', id);
    expect((await reject('finance-2', id, 'x')).response.status).toBe(400);
    const declined = await reject('finance-2', id);
    expect(declined.data).toMatchObject({ status: 'failed', retries: 0, retryRequestedBy: null });
    expect((await ask('finance-2', id)).data?.retryRequestedBy).toBe(FIN2);
    // The asker withdraws their own request.
    expect((await reject('finance-2', id)).data?.retryRequestedBy).toBeNull();
  });

  it('are refused while the payee waits for its new account', async () => {
    const id = await failedPayout();
    await ask('finance-1', id);
    await h.client('svc-vendor-network').POST('/v1/sub-merchants/{partyRef}/outdated', {
      params: { path: { partyRef: VENDOR } },
    });
    expect((await approve('finance-2', id)).error?.error.code).toBe('SUBMERCHANT_OUTDATED');
    expect((await ask('finance-2', id)).error?.error.code).toBe('RETRY_REQUESTED');
    await reject('finance-1', id);
    expect((await ask('finance-2', id)).error?.error.code).toBe('SUBMERCHANT_OUTDATED');
    expect(await payoutRow(id)).toMatchObject({ status: 'failed', retries: 0 });
  });
});
