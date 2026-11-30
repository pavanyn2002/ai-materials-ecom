// A checkout paid by the buyer's lender (docs/design/trade-credit.md TC4, R2-20): a lender-paid
// bank-transfer intent carries a share per seller order, one virtual account funds every share's
// hold from the one credit, the holds lapse, refund and release exactly as a captured checkout's,
// and the books hold no receivable from the buyer: what names them is what Payments holds or owes
// them, never what they owe (the plan's verify). A customer's own transfer of a checkout carries
// its shares too since TD-13 (checkout-transfers.test.ts); a milestone's may carry its holdback.
import { randomUUID } from 'node:crypto';
import { and, eq, inArray } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  holds,
  ledgerAccounts,
  payouts,
  postings,
  reconciliationBreaks,
  refunds,
} from '../src/db/schema';
import { runJobsOnce } from '../src/jobs';
import { trialBalance } from '../src/ledger/journal';
import { balance, eventTypes, kyc, releaseHold } from './fixtures';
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

const SELLER_A = 'org_01M4T0000000000000000TCA01';
const SELLER_B = 'org_01M4T0000000000000000TCB01';
const ORDER_A = 'mto_01M4T000000000000000000TA1';
const ORDER_B = 'mto_01M4T000000000000000000TB1';
const CHECKOUT = 'chk_01M4T000000000000000000TC1';
/** Seller A's goods and freight ₹14,495.12; seller B's ₹12,135.12, as split-intents.test.ts. */
const SHARE_A = 1_449_512n;
const SHARE_B = 1_213_512n;
const TOTAL = SHARE_A + SHARE_B;

const commerce = () => h.client('svc-commerce');
const lenderPaid = (
  options: {
    key?: string;
    payer?: 'lender' | undefined;
    method?: 'checkout' | 'bank_transfer' | 'bank_escrow';
    contributionA?: bigint;
  } = {},
) => {
  const contribution = options.contributionA ?? 0n;
  return commerce().POST('/v1/payment-intents', {
    params: { header: { 'idempotency-key': options.key ?? randomUUID() } },
    body: {
      customerRef: CUSTOMER,
      purpose: 'order',
      purposeRef: CHECKOUT,
      amountPaise: String(TOTAL - contribution),
      method: options.method ?? 'bank_transfer',
      ...('payer' in options
        ? options.payer
          ? { payer: options.payer }
          : {}
        : { payer: 'lender' }),
      shares: [
        {
          purposeRef: ORDER_A,
          amountPaise: String(SHARE_A),
          ...(contribution > 0n ? { contributionPaise: String(contribution) } : {}),
        },
        { purposeRef: ORDER_B, amountPaise: String(SHARE_B) },
      ],
    },
  });
};

let credits = 0;
/** The lender's transfer into the checkout's account. */
async function credit(vaRef: string, amountPaise: bigint) {
  credits += 1;
  const providerPaymentRef = `pay_lender_${credits}`;
  const sent = await h.webhook({
    type: 'virtual_account.credited',
    providerVaRef: vaRef,
    providerPaymentRef,
    amountPaise: String(amountPaise),
  });
  expect(sent.outcome).toBe('processed');
  return providerPaymentRef;
}

const holdRow = async (id: string) =>
  (await h.service.db.select().from(holds).where(eq(holds.id, id)))[0]!;
const shareOf = (data: { holds: { id: string; purposeRef: string }[] }, orderId: string) =>
  data.holds.find((x) => x.purposeRef === orderId)!;

describe('a lender-paid checkout intent (TC4)', () => {
  it('opens one account with a hold per share, keeps the checkout window, and replays', async () => {
    const key = randomUUID();
    const first = await lenderPaid({ key });
    expect(first.response.status, JSON.stringify(first.error)).toBe(201);
    const { intent } = first.data!;
    expect(intent.methodRequested).toBe('bank_transfer');
    expect(intent.checkout).toMatchObject({
      kind: 'bank_transfer',
      vaRef: intent.providerOrderRef,
      amountPaise: String(TOTAL),
    });
    expect(first.data!.holds.map((x) => [x.purposeRef, x.amount.amountPaise, x.status])).toEqual([
      [ORDER_A, String(SHARE_A), 'requested'],
      [ORDER_B, String(SHARE_B), 'requested'],
    ]);
    // The checkout's 30 minutes, not a customer transfer's 72 hours.
    expect(Date.parse(intent.expiresAt) - h.clock.now().getTime()).toBe(30 * 60_000);
    expect(h.provider.virtualAccounts.size).toBe(1);

    const again = await lenderPaid({ key });
    expect(again.data?.intent.id).toBe(intent.id);
    // The same key for the aggregator's checkout is another request.
    const other = await lenderPaid({ key, payer: undefined, method: 'checkout' });
    expect(other.error?.error.code).toBe('IDEMPOTENCY_MISMATCH');
  });

  it('keeps the lender to bank transfers', async () => {
    expect((await lenderPaid({ method: 'checkout' })).error?.error.code).toBe('PAYER_INVALID');
    expect((await lenderPaid({ method: 'bank_escrow' })).error?.error.code).toBe('PAYER_INVALID');
    expect(await h.service.db.select().from(holds)).toHaveLength(0);
    // TD-13 (material-bank-transfer.md T1): the buyer's own transfer may now pay a checkout's
    // shares too; its window is the transfer's own (checkout-transfers.test.ts).
    const own = await lenderPaid({ payer: undefined });
    expect(own.response.status, JSON.stringify(own.error)).toBe(201);
    expect(own.data!.holds).toHaveLength(2);
  });

  it('funds every share from the lender’s one credit, each with its own held event', async () => {
    const { data } = await lenderPaid();
    await credit(data!.intent.providerOrderRef, TOTAL);
    const a = await holdRow(shareOf(data!, ORDER_A).id);
    const b = await holdRow(shareOf(data!, ORDER_B).id);
    expect([a.status, a.amountPaise, b.status, b.amountPaise]).toEqual([
      'held',
      SHARE_A,
      'held',
      SHARE_B,
    ]);
    expect(await balance(h, 'customer_holds', CUSTOMER)).toBe(TOTAL);
    const types = await eventTypes(h);
    expect(types.filter((t) => t === 'payments.hold.held.v1')).toHaveLength(2);
    expect(types.filter((t) => t === 'payments.payment.captured.v1')).toHaveLength(1);
  });

  it('posts {Brand}’s promotion into its share with the credit that funds it', async () => {
    const contribution = 50_000n;
    const { data, error } = await lenderPaid({ contributionA: contribution });
    expect(error).toBeUndefined();
    await credit(data!.intent.providerOrderRef, TOTAL - contribution);
    expect((await holdRow(shareOf(data!, ORDER_A).id)).amountPaise).toBe(SHARE_A);
    expect(await balance(h, 'promotion_expense')).toBe(contribution);
    expect(await balance(h, 'customer_holds', CUSTOMER)).toBe(TOTAL);
  });

  it('returns the promotion with a partial refund of a promoted share (P5)', async () => {
    const contribution = 50_000n;
    const { data } = await lenderPaid({ contributionA: contribution });
    await credit(data!.intent.providerOrderRef, TOTAL - contribution);
    const holdA = shareOf(data!, ORDER_A).id;
    const refunded = await commerce().POST('/v1/holds/{holdId}/refund', {
      params: { path: { holdId: holdA }, header: { 'idempotency-key': randomUUID() } },
      body: { amountPaise: '400000', reason: 'Returned goods', contributionPaise: '20000' },
    });
    expect(refunded.response.status, JSON.stringify(refunded.error)).toBe(201);
    // {Brand}'s part goes back to it; the lender's part to the account that paid.
    expect(await balance(h, 'promotion_expense')).toBe(contribution - 20_000n);
    const [row] = await h.service.db.select().from(refunds).where(eq(refunds.holdId, holdA));
    expect(row).toMatchObject({ amountPaise: 400_000n, contributionPaise: 20_000n });
  });

  it('refunds a second credit after funding as a duplicate, with no second contribution', async () => {
    const contribution = 50_000n;
    const { data } = await lenderPaid({ contributionA: contribution });
    await credit(data!.intent.providerOrderRef, TOTAL - contribution);
    const again = await credit(data!.intent.providerOrderRef, TOTAL - contribution);
    const [refund] = await h.service.db
      .select()
      .from(refunds)
      .where(eq(refunds.providerPaymentRef, again));
    expect(refund).toMatchObject({
      amountPaise: TOTAL - contribution,
      reason: 'duplicate_payment',
    });
    const breaks = await h.service.db
      .select({ kind: reconciliationBreaks.kind })
      .from(reconciliationBreaks);
    expect(breaks).toEqual([{ kind: 'DUPLICATE_PAYMENT' }]);
    expect(await balance(h, 'promotion_expense')).toBe(contribution);
    // The holds still hold exactly the checkout.
    expect((await holdRow(shareOf(data!, ORDER_A).id)).amountPaise).toBe(SHARE_A);
  });

  it('refunds a short credit, then funds with a whole one and refunds its excess', async () => {
    const { data } = await lenderPaid();
    const short = await credit(data!.intent.providerOrderRef, TOTAL - 1n);
    expect((await holdRow(shareOf(data!, ORDER_A).id)).status).toBe('requested');
    const whole = await credit(data!.intent.providerOrderRef, TOTAL + 100n);
    for (const share of data!.holds) expect((await holdRow(share.id)).status).toBe('held');
    const back = await h.service.db
      .select({ ref: refunds.providerPaymentRef, amount: refunds.amountPaise })
      .from(refunds)
      .where(eq(refunds.holdId, data!.intent.holdId));
    expect(back).toEqual(
      expect.arrayContaining([
        { ref: short, amount: TOTAL - 1n },
        { ref: whole, amount: 100n },
      ]),
    );
    // No promotion was paid in for a credit that funded nothing.
    expect(await balance(h, 'promotion_expense')).toBe(0n);
  });

  it('lapses every share when the window closes unpaid; a late credit goes back', async () => {
    const { data } = await lenderPaid();
    h.clock.advance(31 * 60_000);
    await runJobsOnce(h.services);
    for (const share of data!.holds) expect((await holdRow(share.id)).status).toBe('void');
    expect((await eventTypes(h)).filter((t) => t === 'payments.intent.expired.v1')).toHaveLength(2);
    expect(h.provider.virtualAccounts.get(data!.intent.providerOrderRef)?.closed).toBe(true);
    const late = await credit(data!.intent.providerOrderRef, TOTAL);
    const [refund] = await h.service.db
      .select()
      .from(refunds)
      .where(eq(refunds.providerPaymentRef, late));
    expect(refund).toMatchObject({ amountPaise: TOTAL, reason: 'late_payment' });
    const breaks = await h.service.db
      .select({ kind: reconciliationBreaks.kind })
      .from(reconciliationBreaks);
    expect(breaks).toEqual([{ kind: 'LATE_PAYMENT' }]);
  });
});

describe('a credit purchase through to the books (the plan’s verify)', () => {
  /** A registered seller's linked account, activated by the aggregator. */
  async function activeSeller(partyRef: string, gstin: string) {
    const res = await h.client('svc-vendor-network').POST('/v1/sub-merchants', {
      body: {
        ...kyc(partyRef, 'registered'),
        partyKind: 'seller',
        gstin,
        pan: gstin.slice(2, 12),
      },
    });
    expect(res.response.status, JSON.stringify(res.error)).toBe(201);
    const account = h.provider.accounts.get(partyRef)!;
    await h.webhook({
      type: 'submerchant.updated',
      providerAccountRef: account.providerAccountRef,
      status: 'activated',
    });
  }

  it('holds and releases like any order, refunds go to the lender, and no receivable is booked', async () => {
    await activeSeller(SELLER_A, '29AAECK1234M1Z2');
    await activeSeller(SELLER_B, '29AABCS1234Q1Z5');
    const { data } = await lenderPaid();
    const paidBy = await credit(data!.intent.providerOrderRef, TOTAL);
    const holdA = shareOf(data!, ORDER_A).id;
    const holdB = shareOf(data!, ORDER_B).id;

    // Seller A's goods come back: refunded to the account that paid, the lender's.
    const returned = await commerce().POST('/v1/holds/{holdId}/refund', {
      params: { path: { holdId: holdA }, header: { 'idempotency-key': randomUUID() } },
      body: { amountPaise: '472000', reason: 'Returned goods' },
    });
    expect(returned.response.status, JSON.stringify(returned.error)).toBe(201);
    const [refundRow] = await h.service.db.select().from(refunds).where(eq(refunds.holdId, holdA));
    expect(refundRow).toMatchObject({ providerPaymentRef: paidBy, amountPaise: 472_000n });

    // Seller B is released with the same breakdown a captured checkout's share takes.
    const released = await releaseHold(h, 'svc-projects', holdB, {
      payeeRef: SELLER_B,
      payeeKind: 'seller',
      gstClassification: 'registered',
      supplyPaise: '1180000',
      supplyTaxablePaise: '1000000',
      platformFeePaise: '28400',
      platformFeeGstPaise: '5112',
      platformFeeSacCode: '996812',
      platformFeeDescription: 'Freight: delivery of the goods to the site',
      commissionPaise: '50000',
      commissionGstPaise: '9000',
      tdsPaise: '1000',
      tcsCgstPaise: '2500',
      tcsSgstPaise: '2500',
      customerStateCode: '29',
      payeeStateCode: '29',
    } as never);
    expect(released.response.status, JSON.stringify(released.error)).toBe(200);
    const [payout] = await h.service.db.select().from(payouts).where(eq(payouts.holdId, holdB));
    expect(payout?.amountPaise).toBe(1_180_000n - 1_000n - 5_000n - 59_000n);
    // Paid out to the seller as any released share (settled when the transfer is).
    expect(['releasing', 'released']).toContain((await holdRow(holdB)).status);

    // F8: every posting that names the buyer is on an account of what is held for or owed to
    // them; no asset account names them, and the chart has no account for credit to them.
    const named = await h.service.db
      .select({ code: postings.accountCode, type: ledgerAccounts.type })
      .from(postings)
      .innerJoin(ledgerAccounts, eq(ledgerAccounts.code, postings.accountCode))
      .where(eq(postings.partyRef, CUSTOMER));
    expect(new Set(named.map((p) => p.code))).toEqual(
      new Set(['customer_holds', 'refunds_payable']),
    );
    expect(named.every((p) => p.type === 'liability')).toBe(true);
    const assetsNamingAnyone = await h.service.db
      .select({ id: postings.id })
      .from(postings)
      .innerJoin(ledgerAccounts, eq(ledgerAccounts.code, postings.accountCode))
      .where(
        and(
          eq(ledgerAccounts.type, 'asset'),
          inArray(postings.partyRef, [CUSTOMER, SELLER_A, SELLER_B]),
        ),
      );
    expect(assetsNamingAnyone).toEqual([]);
    const accounts = (await h.service.db.select({ code: ledgerAccounts.code }).from(ledgerAccounts))
      .map((a) => a.code)
      .filter((code) => /receivable|loan|credit/.test(code));
    // The chart's only receivables are not lending: input tax credit, R3-05's ad invoices to
    // sellers, and FG-12's refund costs set off against a payee. No loan or credit account
    // exists, and this purchase booked nothing to ads or set-offs.
    expect(accounts.sort()).toEqual([
      'ads_receivable',
      'itc_receivable',
      'payee_set_off_receivable',
    ]);
    const adsPostings = await h.service.db
      .select({ id: postings.id })
      .from(postings)
      .where(inArray(postings.accountCode, ['ads_receivable', 'payee_set_off_receivable']));
    expect(adsPostings).toEqual([]);
    // What Payments holds for the buyer: what the lender paid, less the refund and the release.
    expect(await balance(h, 'customer_holds', CUSTOMER)).toBe(TOTAL - 472_000n - SHARE_B);
  });
});
