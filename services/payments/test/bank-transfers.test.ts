// Bank transfers (docs/design/bank-transfers.md B1–B4): a virtual account per intent, credits that
// add up to fund the hold, the excess, late credits and a window that closes short refunded to the
// account they came from, and the ledger balanced throughout.
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { bankTransferCredits, holds, paymentIntents, refunds } from '../src/db/schema';
import { runJobsOnce } from '../src/jobs';
import { trialBalance } from '../src/ledger/journal';
import { balance, eventTypes } from './fixtures';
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

const LAKH = 10_000_000n; // ₹1,00,000 in paise
const AMOUNT = 2n * LAKH + 3_600_000n; // ₹2,36,000

async function openTransfer(amountPaise = AMOUNT) {
  const res = await h.client('svc-commerce').POST('/v1/payment-intents', {
    params: { header: { 'idempotency-key': randomUUID() } },
    body: {
      customerRef: CUSTOMER,
      purpose: 'milestone',
      purposeRef: 'pms_01M4T0000000000000000BANK1',
      amountPaise: amountPaise.toString(),
      method: 'bank_transfer',
    },
  });
  if (!res.data) throw new Error(`intent failed: ${JSON.stringify(res.error)}`);
  return res.data;
}

let credits = 0;
const credit = (vaRef: string, amountPaise: bigint) => {
  credits += 1;
  return h.webhook({
    type: 'virtual_account.credited',
    providerVaRef: vaRef,
    providerPaymentRef: `pay_bt_${credits}`,
    amountPaise: amountPaise.toString(),
  });
};

const intentRow = async (id: string) =>
  (await h.service.db.select().from(paymentIntents).where(eq(paymentIntents.id, id)))[0]!;
const holdRow = async (id: string) =>
  (await h.service.db.select().from(holds).where(eq(holds.id, id)))[0]!;
const refundsOf = (holdId: string) =>
  h.service.db.select().from(refunds).where(eq(refunds.holdId, holdId));

describe('a bank-transfer intent (B1)', () => {
  it('opens a virtual account for this payment alone and shows how to pay it', async () => {
    const { intent, hold } = await openTransfer();
    expect(intent.methodRequested).toBe('bank_transfer');
    expect(intent.checkout).toMatchObject({
      kind: 'bank_transfer',
      accountNumber: expect.stringMatching(/^\d{17}$/),
      ifsc: 'MOCK0000001',
      upiId: expect.stringContaining('@mock'),
      upiQr: expect.not.stringContaining('am='),
      amountPaise: AMOUNT.toString(),
    });
    // The 72-hour window, not the checkout's 30 minutes.
    expect(Date.parse(intent.expiresAt) - h.clock.now().getTime()).toBe(72 * 3_600_000);
    expect(hold.status).toBe('requested');
    expect(h.provider.virtualAccounts.get(intent.providerOrderRef)?.intentId).toBe(intent.id);
  });
});

describe('credits (B2, B3)', () => {
  it('funds the hold with one exact credit, posts F1 and tells the caller', async () => {
    const { intent, hold } = await openTransfer();
    expect((await credit(intent.providerOrderRef, AMOUNT)).outcome).toBe('processed');
    expect(await holdRow(hold.id)).toMatchObject({ status: 'held', amountPaise: AMOUNT });
    expect(await intentRow(intent.id)).toMatchObject({
      status: 'captured',
      paidPaise: AMOUNT,
      capturedPaise: AMOUNT,
      method: 'bank_transfer',
    });
    expect(await balance(h, 'customer_holds', CUSTOMER)).toBe(AMOUNT);
    expect(await eventTypes(h)).toEqual(
      expect.arrayContaining(['payments.payment.captured.v1', 'payments.hold.held.v1']),
    );
    expect(await trialBalance(h.service.db)).toBe(0n);
  });

  it('refunds a short transfer at once, and funds with a whole one, refunding its excess', async () => {
    const { intent, hold } = await openTransfer();
    // B2: one transfer funds the hold; a short one goes straight back.
    await credit(intent.providerOrderRef, LAKH);
    expect(await holdRow(hold.id)).toMatchObject({ status: 'requested' });
    expect(await intentRow(intent.id)).toMatchObject({
      status: 'created',
      paidPaise: 0n,
      lastFailureCode: 'bank_transfer_short',
    });
    expect((await refundsOf(hold.id)).map((r) => r.amountPaise)).toEqual([LAKH]);
    // ₹2,50,000: ₹2,36,000 funds the hold, ₹14,000 goes back to the same account.
    await credit(intent.providerOrderRef, AMOUNT + 1_400_000n);
    expect(await holdRow(hold.id)).toMatchObject({ status: 'held', amountPaise: AMOUNT });
    expect(await intentRow(intent.id)).toMatchObject({
      providerPaymentRef: `pay_bt_${credits}`,
      capturedPaise: AMOUNT,
    });
    const back = await refundsOf(hold.id);
    expect(back.map((r) => [r.providerPaymentRef, r.amountPaise])).toEqual([
      [`pay_bt_${credits - 1}`, LAKH],
      [`pay_bt_${credits}`, 1_400_000n],
    ]);
    // The hold holds exactly the amount; what went back is owed to the customer.
    expect(await balance(h, 'customer_holds', CUSTOMER)).toBe(AMOUNT);
    expect(await trialBalance(h.service.db)).toBe(0n);
  });

  it('refunds a late credit in full with a break, and records each credit once', async () => {
    const { intent } = await openTransfer();
    await credit(intent.providerOrderRef, AMOUNT);
    await credit(intent.providerOrderRef, 5_000_00n);
    const rows = await h.service.db
      .select()
      .from(bankTransferCredits)
      .where(eq(bankTransferCredits.intentId, intent.id));
    expect(rows.map((r) => r.appliedPaise)).toEqual([AMOUNT, 0n]);
    expect((await refundsOf(intent.holdId)).map((r) => r.amountPaise)).toEqual([5_000_00n]);
    // The same webhook again changes nothing.
    const again = await h.webhook({
      type: 'virtual_account.credited',
      providerVaRef: intent.providerOrderRef,
      providerPaymentRef: `pay_bt_${credits}`,
      amountPaise: '500000',
    });
    expect(again.outcome).toBe('processed');
    expect(
      await h.service.db
        .select()
        .from(bankTransferCredits)
        .where(eq(bankTransferCredits.intentId, intent.id)),
    ).toHaveLength(2);
    expect(await trialBalance(h.service.db)).toBe(0n);
  });
});

describe('the window (§3 step 3)', () => {
  it('expires unpaid when it closes, having refunded each short transfer, and closes the account', async () => {
    const { intent, hold } = await openTransfer();
    await credit(intent.providerOrderRef, LAKH);
    await credit(intent.providerOrderRef, LAKH / 2n);
    h.clock.advance(73 * 3_600_000);
    await runJobsOnce(h.services);
    expect((await intentRow(intent.id)).status).toBe('expired');
    expect((await holdRow(hold.id)).status).toBe('void');
    expect((await refundsOf(hold.id)).map((r) => r.amountPaise)).toEqual([LAKH, LAKH / 2n]);
    expect((await intentRow(intent.id)).vaClosedAt).not.toBeNull();
    expect(h.provider.virtualAccounts.get(intent.providerOrderRef)?.closed).toBe(true);
    expect(await trialBalance(h.service.db)).toBe(0n);
  });

  it('closes the account once the hold is funded', async () => {
    const { intent } = await openTransfer();
    await credit(intent.providerOrderRef, AMOUNT);
    await runJobsOnce(h.services);
    expect(h.provider.virtualAccounts.get(intent.providerOrderRef)?.closed).toBe(true);
  });

  it('cancels an open transfer for a switch: a transfer after it is late and refunded', async () => {
    const { intent, hold } = await openTransfer();
    const cancelled = await h.client('svc-commerce').POST('/v1/payment-intents/{intentId}/cancel', {
      params: { path: { intentId: intent.id } },
    });
    expect(cancelled.data?.status, JSON.stringify(cancelled.error)).toBe('expired');
    expect((await holdRow(hold.id)).status).toBe('void');
    await credit(intent.providerOrderRef, AMOUNT);
    expect((await refundsOf(hold.id)).map((r) => r.reason)).toEqual(['late_payment']);
    // A paid intent cannot be cancelled.
    const paid = await openTransfer();
    await credit(paid.intent.providerOrderRef, AMOUNT);
    const refused = await h.client('svc-commerce').POST('/v1/payment-intents/{intentId}/cancel', {
      params: { path: { intentId: paid.intent.id } },
    });
    expect(refused.error?.error.code).toBe('INTENT_PAID');
    expect(await trialBalance(h.service.db)).toBe(0n);
  });

  it('refuses shares on a quick job’s bank transfer (a checkout’s and a milestone’s may carry them)', async () => {
    const res = await h.client('svc-commerce').POST('/v1/payment-intents', {
      params: { header: { 'idempotency-key': randomUUID() } },
      body: {
        customerRef: CUSTOMER,
        purpose: 'quick_job',
        purposeRef: 'ord_bt',
        amountPaise: '200000',
        method: 'bank_transfer',
        shares: [{ purposeRef: 'ord_bt', amountPaise: '200000' }],
      },
    });
    expect(res.error?.error.code).toBe('SHARES_INVALID');
  });
});
