// EMI, pay-later and bank offers at the aggregator, and no-cost EMI through {Brand}'s contribution
// (docs/design/financing.md, R2-18): the checkout options; an order restricted to one EMI plan;
// a no-cost EMI order reconciles with its contribution equal to the subvention; a payment off the
// plan is refunded in full and funds nothing (F3); a capture's offer is recorded; Razorpay's mapping.
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  paymentIntents,
  payouts,
  reconciliationBreaks,
  refunds,
  type BreakKind,
} from '../src/db/schema';
import { trialBalance } from '../src/ledger/journal';
import { MOCK_CHECKOUT_OPTIONS } from '../src/providers/mock';
import {
  parseRazorpayOffers,
  RazorpayProvider,
  toCheckoutOptions,
  toProviderEvent,
} from '../src/providers/razorpay';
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

const SELLER_A = 'org_01M4T0000000000000000SEA01';
const ORDER_A = 'mto_01M4T000000000000000000A01';
const ORDER_B = 'mto_01M4T000000000000000000B01';
const CHECKOUT = 'chk_01M4T000000000000000000C01';
/** Seller A's goods ₹14,160 with freight; seller B's ₹11,800 with freight (promotions.test). */
const SHARE_A = 1_449_512n;
const SHARE_B = 1_213_512n;
/** The interest subvention core-api computed for the plan, spread over the two orders. */
const SUB_A = 52_310n;
const SUB_B = 43_791n;
const PAID = SHARE_A + SHARE_B - SUB_A - SUB_B;
const PLAN = { tenureMonths: 6, issuer: 'HDFC' };

const commerce = () => h.client('svc-commerce');
const finance = () => h.client('finance-1');

function noCostIntent(key = randomUUID(), emi: { tenureMonths: number; issuer?: string } = PLAN) {
  return commerce().POST('/v1/payment-intents', {
    params: { header: { 'idempotency-key': key } },
    body: {
      customerRef: CUSTOMER,
      purpose: 'order',
      purposeRef: CHECKOUT,
      amountPaise: String(PAID),
      shares: [
        { purposeRef: ORDER_A, amountPaise: String(SHARE_A), contributionPaise: String(SUB_A) },
        { purposeRef: ORDER_B, amountPaise: String(SHARE_B), contributionPaise: String(SUB_B) },
      ],
      emi,
    },
  });
}

let paymentsMade = 0;
async function capture(
  providerOrderRef: string,
  amountPaise: bigint,
  extra: {
    method?: string;
    emiTenureMonths?: number | null;
    emiIssuer?: string | null;
    offerRef?: string;
  } = {},
) {
  paymentsMade += 1;
  const providerPaymentRef = `pay_emi_${paymentsMade}`;
  const sent = await h.webhook({
    type: 'payment.captured',
    providerOrderRef,
    providerPaymentRef,
    amountPaise: String(amountPaise),
    method: extra.method ?? 'emi',
    // The plan's own length and issuer unless a test says otherwise (null: not reported).
    ...(extra.emiTenureMonths === null ? {} : { emiTenureMonths: extra.emiTenureMonths ?? 6 }),
    ...(extra.emiIssuer === null ? {} : { emiIssuer: extra.emiIssuer ?? 'HDFC' }),
    ...(extra.offerRef ? { offerRef: extra.offerRef } : {}),
  });
  expect(sent.outcome).toBe('processed');
  return providerPaymentRef;
}

const breaksOf = async (kind: BreakKind) =>
  h.service.db.select().from(reconciliationBreaks).where(eq(reconciliationBreaks.kind, kind));

describe('the checkout options (financing.md §5)', () => {
  it("answers the aggregator's EMI plans, pay-later and bank offers to core-api", async () => {
    const res = await commerce().GET('/v1/checkout-options');
    expect(res.response.status, JSON.stringify(res.error)).toBe(200);
    expect(res.data?.emiPlans).toHaveLength(MOCK_CHECKOUT_OPTIONS.emiPlans.length);
    expect(res.data?.emiPlans[0]).toEqual({
      issuer: 'KONKAN',
      issuerName: 'Konkan Bank',
      tenureMonths: 3,
      annualRateBps: 1500,
      minAmountPaise: '300000',
    });
    expect(res.data?.payLater[0]).toMatchObject({ provider: 'mock_paylater' });
    expect(res.data?.offers.map((o) => o.ref)).toEqual([
      'offer_mock_konkan_card',
      'offer_mock_godavari_emi',
    ]);
  });

  it('is for services that open intents, and says when the aggregator is down', async () => {
    expect((await h.client('customer').GET('/v1/checkout-options')).response.status).toBe(403);
    h.provider.failNext('checkoutOptions');
    const down = await commerce().GET('/v1/checkout-options');
    expect(down.error?.error.code).toBe('PROVIDER_UNAVAILABLE');
  });
});

describe('an order restricted to one EMI plan (F3)', () => {
  it('asks the aggregator for an EMI-only order and keeps the plan on the intent', async () => {
    const { data, response, error } = await noCostIntent();
    expect(response.status, JSON.stringify(error)).toBe(201);
    expect(data?.intent.emiPlan).toEqual(PLAN);
    expect(data?.intent.checkout).toMatchObject({
      method: 'emi',
      emiTenureMonths: 6,
      emiIssuer: 'HDFC',
    });
    const [order] = [...h.provider.orders.values()];
    expect(order).toMatchObject({ amountPaise: PAID, emi: PLAN });
  });

  it('replays on its key, and treats another plan as another request', async () => {
    const key = randomUUID();
    const first = await noCostIntent(key);
    expect((await noCostIntent(key)).data?.intent.id).toBe(first.data?.intent.id);
    const other = await noCostIntent(key, { tenureMonths: 9, issuer: 'HDFC' });
    expect(other.error?.error.code).toBe('IDEMPOTENCY_MISMATCH');
  });

  it('refuses an EMI plan on a bank transfer', async () => {
    const res = await commerce().POST('/v1/payment-intents', {
      params: { header: { 'idempotency-key': randomUUID() } },
      body: {
        customerRef: CUSTOMER,
        purpose: 'milestone',
        purposeRef: 'pms_01M4T000000000000000000M01',
        amountPaise: '20000000',
        method: 'bank_transfer',
        emi: PLAN,
      },
    });
    expect(res.error?.error.code).toBe('EMI_INVALID');
  });
});

describe('a no-cost EMI order (the Verify: it reconciles, contribution = the subvention)', () => {
  it("books the subvention as {Brand}'s promotion, pays the seller in full and reconciles", async () => {
    // The seller's payout account.
    const onboarded = await h.client('svc-vendor-network').POST('/v1/sub-merchants', {
      body: {
        ...kyc(SELLER_A, 'registered'),
        partyKind: 'seller',
        gstin: '29AAECK1234M1Z2',
        pan: 'AAECK1234M',
      },
    });
    expect(onboarded.response.status, JSON.stringify(onboarded.error)).toBe(201);
    await h.webhook({
      type: 'submerchant.updated',
      providerAccountRef: h.provider.accounts.get(SELLER_A)!.providerAccountRef,
      status: 'activated',
    });

    const { data } = await noCostIntent();
    const holdA = data!.holds.find((x) => x.purposeRef === ORDER_A)!.id;
    // The bank lends the customer's part; the aggregator captures it by EMI.
    const paymentRef = await capture(data!.intent.providerOrderRef, PAID);
    expect(await balance(h, 'promotion_expense')).toBe(SUB_A + SUB_B);
    expect(await balance(h, 'funds_at_pa')).toBe(PAID);
    expect(await balance(h, 'customer_holds', CUSTOMER)).toBe(SHARE_A + SHARE_B);

    // Seller A is paid its whole order from {Brand}'s balance, as for any promotion (P3).
    const released = await releaseHold(h, 'svc-projects', holdA, {
      payeeRef: SELLER_A,
      payeeKind: 'seller',
      gstClassification: 'registered',
      supplyPaise: '1416000',
      supplyTaxablePaise: '1200000',
      platformFeePaise: '28400',
      platformFeeGstPaise: '5112',
      platformFeeSacCode: '996812',
      platformFeeDescription: 'Freight: delivery of the goods to the site',
      commissionPaise: '60000',
      commissionGstPaise: '10800',
      tdsPaise: '1200',
      tcsCgstPaise: '3000',
      tcsSgstPaise: '3000',
      customerStateCode: '29',
      payeeStateCode: '29',
    } as never);
    expect(released.response.status, JSON.stringify(released.error)).toBe(200);
    const [payout] = await h.service.db.select().from(payouts).where(eq(payouts.holdId, holdA));
    expect(h.provider.transfers.get(payout!.providerTransferRef!)).toMatchObject({
      fromBalance: true,
      amountPaise: payout!.amountPaise,
    });
    await h.webhook({
      type: 'transfer.settled',
      providerTransferRef: payout!.providerTransferRef!,
      payoutId: payout!.id,
    });

    // The aggregator reports the EMI capture and the transfer; the day reconciles clean.
    const at = h.clock.now();
    h.provider.reports.set('2026-10-13', [
      {
        type: 'payment',
        providerRef: paymentRef,
        amountPaise: PAID,
        feePaise: 0n,
        taxPaise: 0n,
        occurredAt: at,
      },
      {
        type: 'transfer',
        providerRef: payout!.providerTransferRef!,
        amountPaise: payout!.amountPaise,
        feePaise: 0n,
        taxPaise: 0n,
        occurredAt: at,
      },
    ]);
    h.clock.set(new Date('2026-10-14T07:00:00+05:30'));
    const imported = await finance().POST('/v1/settlement-reports/import', {
      body: { reportDate: '2026-10-13' },
    });
    expect(imported.data, JSON.stringify(imported.error)).toMatchObject({ lineCount: 2 });
    const run = await finance().POST('/v1/reconciliation/run', {
      body: { runDate: '2026-10-13' },
    });
    expect(run.data?.breaksFound).toBe(0);
    const open = await finance().GET('/v1/reconciliation/breaks', { params: { query: {} } });
    expect(open.data?.breaks).toEqual([]);
  });

  it('returns the contribution to {Brand} when an EMI order is refunded (P5)', async () => {
    const { data } = await noCostIntent();
    await capture(data!.intent.providerOrderRef, PAID);
    const holdA = data!.holds.find((x) => x.purposeRef === ORDER_A)!.id;
    const refunded = await commerce().POST('/v1/holds/{holdId}/refund', {
      params: { path: { holdId: holdA }, header: { 'idempotency-key': randomUUID() } },
      body: {
        amountPaise: String(SHARE_A - SUB_A),
        reason: 'Cancelled',
        contributionPaise: String(SUB_A),
      },
    });
    expect(refunded.response.status, JSON.stringify(refunded.error)).toBe(201);
    expect(await balance(h, 'promotion_expense')).toBe(SUB_B);
  });
});

describe('a payment off the plan (F3: the subvention is given only on its plan)', () => {
  it.each([
    ['by UPI', { method: 'upi' }],
    ['by card in full', { method: 'card' }],
    ['over another length', { emiTenureMonths: 12 }],
    ['with no length reported', { emiTenureMonths: null }],
    ['on another bank’s card', { emiIssuer: 'ICICI' }],
    ['with no bank reported', { emiIssuer: null }],
  ] as const)('refuses one %s: refunded in full, nothing funded', async (_name, extra) => {
    const { data } = await noCostIntent();
    await capture(data!.intent.providerOrderRef, PAID, extra);
    // Nothing of {Brand}'s was paid and no hold took the money.
    expect(await balance(h, 'promotion_expense')).toBe(0n);
    expect(await balance(h, 'customer_holds', CUSTOMER)).toBe(0n);
    const [intent] = await h.service.db
      .select()
      .from(paymentIntents)
      .where(eq(paymentIntents.id, data!.intent.id));
    expect([intent?.status, intent?.lastFailureCode]).toEqual(['expired', 'emi_plan_mismatch']);
    for (const hold of data!.holds) {
      const read = await commerce().GET('/v1/holds/{holdId}', {
        params: { path: { holdId: hold.id } },
      });
      expect(read.data?.status).toBe('void');
    }
    // The whole payment goes back to its source; the checkout lapses with the intent.
    const [refund] = await h.service.db
      .select()
      .from(refunds)
      .where(eq(refunds.reason, 'emi_plan_mismatch'));
    expect([refund?.amountPaise, refund?.kind]).toEqual([PAID, 'excess_payment']);
    expect(await eventTypes(h)).toContain('payments.intent.expired.v1');
    expect(await breaksOf('AMOUNT_MISMATCH')).toHaveLength(0);
  });
});

describe('bank offers (Q2: issuer-funded, settled in full)', () => {
  it('records the offer a capture used; the books see an ordinary capture', async () => {
    const opened = await commerce().POST('/v1/payment-intents', {
      params: { header: { 'idempotency-key': randomUUID() } },
      body: {
        customerRef: CUSTOMER,
        purpose: 'order',
        purposeRef: ORDER_A,
        amountPaise: '1000000',
      },
    });
    await capture(opened.data!.intent.providerOrderRef, 1_000_000n, {
      method: 'card',
      offerRef: 'offer_mock_konkan_card',
    });
    const [row] = await h.service.db
      .select()
      .from(paymentIntents)
      .where(eq(paymentIntents.id, opened.data!.intent.id));
    expect([row?.status, row?.offerRef, row?.emiPlan]).toEqual([
      'captured',
      'offer_mock_konkan_card',
      null,
    ]);
    expect(await breaksOf('AMOUNT_MISMATCH')).toHaveLength(0);
  });
});

describe('Razorpay (financing.md §6)', () => {
  it('reads EMI plans from /v1/methods, rates as basis points, and offers from configuration', async () => {
    const offers = parseRazorpayOffers(
      JSON.stringify([
        {
          ref: 'offer_ABC',
          title: '10% off on HDFC cards',
          issuer: 'HDFC',
          method: 'card',
          percentBps: 1000,
          flatPaise: null,
          maxDiscountPaise: '150000',
          minAmountPaise: '500000',
          validUntil: '2027-03-31T18:29:59.000Z',
        },
      ]),
    );
    const fetchImpl = (async () =>
      new Response(
        JSON.stringify({
          emi_plans: {
            HDFC: { min_amount: 300000, plans: { '3': 15, '6': '15.5' } },
            UTIB: { min_amount: 250000, plans: { '9': 14.99, x: 12 } },
          },
          paylater: { lazypay: true, simpl: false },
        }),
        { status: 200 },
      )) as unknown as typeof fetch;
    const provider = new RazorpayProvider({
      keyId: 'rzp_test_key',
      keySecret: 'secret',
      webhookSecret: 'razorpay-webhook-secret-test',
      fetch: fetchImpl,
      offers,
    });
    const options = await provider.checkoutOptions();
    expect(
      options.emiPlans.map((p) => [p.issuer, p.issuerName, p.tenureMonths, p.annualRateBps]),
    ).toEqual([
      ['HDFC', 'HDFC Bank', 3, 1500],
      ['HDFC', 'HDFC Bank', 6, 1550],
      ['UTIB', 'Axis Bank', 9, 1499],
    ]);
    expect(options.payLater.map((p) => p.provider)).toEqual(['lazypay']);
    expect(options.offers[0]).toMatchObject({ ref: 'offer_ABC', maxDiscountPaise: 150_000n });
    expect(toCheckoutOptions({}, []).emiPlans).toEqual([]);
    expect(() => parseRazorpayOffers('[{"ref":"x"}]')).toThrow();
  });

  it('restricts an EMI order through the checkout block, and maps the offer and plan of a payment', async () => {
    let sent: unknown;
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      sent = JSON.parse(init.body as string);
      return new Response(JSON.stringify({ id: 'order_1' }), { status: 200 });
    }) as unknown as typeof fetch;
    const provider = new RazorpayProvider({
      keyId: 'rzp_test_key',
      keySecret: 'secret',
      webhookSecret: 'razorpay-webhook-secret-test',
      fetch: fetchImpl,
    });
    const order = await provider.createOrder({
      intentId: 'pi_1',
      amountPaise: 2_000_000n,
      customerRef: CUSTOMER,
      emi: PLAN,
    });
    expect(sent).toMatchObject({ notes: { emi_tenure: '6' } });
    expect(order.checkout).toMatchObject({
      method: 'emi',
      emiTenureMonths: 6,
      config: { display: { sequence: ['block.emi'], preferences: { show_default_blocks: false } } },
    });
    expect(
      toProviderEvent({
        event: 'payment.captured',
        payload: {
          payment: {
            entity: {
              id: 'pay_1',
              order_id: 'order_1',
              amount: 1_900_000,
              method: 'emi',
              offer_id: 'offer_ABC',
              emi_plan: { duration: 6 },
              card: { issuer: 'HDFC' },
            },
          },
        },
      }),
    ).toEqual({
      type: 'payment.captured',
      providerOrderRef: 'order_1',
      providerPaymentRef: 'pay_1',
      amountPaise: '1900000',
      method: 'emi',
      offerRef: 'offer_ABC',
      emiTenureMonths: 6,
      emiIssuer: 'HDFC',
    });
  });
});
