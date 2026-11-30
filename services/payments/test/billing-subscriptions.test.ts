// The Pro subscription's billing at Payments (docs/design/pro-subscription.md P3–P5): the
// aggregator's plan and subscription, its signed webhooks, each charge recorded once with its
// journal entry and {Brand}'s invoice from the vendor's state's registration, and every charge
// reconciling with the ledger.
import fc from 'fast-check';
import { eq, like } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  billingCharges,
  billingSubscriptions,
  invoices,
  journalEntries,
  outboxEvents,
  postings,
  reconciliationBreaks,
} from '../src/db/schema';
import { trialBalance } from '../src/ledger/journal';
import { balance } from './fixtures';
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

const DAY = 86_400_000;
const VENDOR = 'org_01M4T0000000000000000PR001';
const VENDOR_HYD = 'org_01M4T0000000000000000PR002';
const HEAD = '29AAAAA0000A1Z5';
const TELANGANA = { gstin: '36AAAAA0000A1Z5', address: 'Test office, Hyderabad, Telangana' };

/** ₹999 a month and its 18%: ₹179.82; ₹1,178.82 charged. */
const PRICE = { taxablePaise: '99900', gstRateBps: 1800, gstPaise: '17982' };
const RECIPIENT = {
  name: 'Sharma Interiors',
  gstin: '29ABCDE1234F1Z5',
  stateCode: '29',
  address: '14 Old Madras Road, Bengaluru, KA 560016',
};

type Body = Record<string, unknown> & { error?: { code: string } };

async function call(method: 'GET' | 'POST', url: string, token: string, payload?: object) {
  const res = await h.app.inject({
    method,
    url,
    headers: { authorization: `Bearer ${token}` },
    ...(payload === undefined ? {} : { payload: payload as Record<string, unknown> }),
  });
  return { status: res.statusCode, body: res.json() as Body };
}

const KEY = '9b2f3c4e-1a2b-4c3d-8e9f-0a1b2c3d4e5f';
const keyOf = (n: number) => `9b2f3c4e-1a2b-4c3d-8e9f-${String(n).padStart(12, '0')}`;

const request = (partyRef: string, overrides: Record<string, unknown> = {}) => ({
  partyRef,
  ...PRICE,
  recipient: RECIPIENT,
  startAt: h.clock.now().toISOString(),
  ...overrides,
});

/** POST /v1/subscriptions as core-api (or `token`), with an Idempotency-Key. */
async function create(body: object, key: string, token = 'svc-core-api') {
  const res = await h.app.inject({
    method: 'POST',
    url: '/v1/subscriptions',
    headers: { authorization: `Bearer ${token}`, 'idempotency-key': key },
    payload: body as Record<string, unknown>,
  });
  return { status: res.statusCode, body: res.json() as Body };
}

async function subscribe(
  partyRef = VENDOR,
  key = KEY,
  overrides: Record<string, unknown> = {},
): Promise<{ id: string; ref: string }> {
  const res = await create(request(partyRef, overrides), key);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  const [row] = await h.service.db
    .select()
    .from(billingSubscriptions)
    .where(eq(billingSubscriptions.id, res.body.id as string));
  return { id: row!.id, ref: row!.providerSubscriptionRef! };
}

function charged(ref: string, paymentRef: string, amountPaise = '117882') {
  const start = h.clock.now();
  return {
    type: 'subscription.charged' as const,
    providerSubscriptionRef: ref,
    providerPaymentRef: paymentRef,
    amountPaise,
    periodStart: start.toISOString(),
    periodEnd: new Date(start.getTime() + 30 * DAY).toISOString(),
  };
}

const eventsOf = async (type: string) =>
  (await h.service.db.select().from(outboxEvents).where(eq(outboxEvents.type, type))).map(
    (e) => (e.envelope as { data: Record<string, unknown> }).data,
  );

const allCharges = () => h.service.db.select().from(billingCharges);

describe('subscribing (P3)', () => {
  it('makes the aggregator’s plan once per amount and its subscription, replayed by its key', async () => {
    const first = await subscribe();
    expect(first.ref).toBeTruthy();
    expect(h.provider.subscriptions.get(first.ref)?.subscriptionId).toBe(first.id);
    const again = await create(request(VENDOR), KEY);
    expect(again.status).toBe(201);
    expect(again.body.id).toBe(first.id);
    expect(again.body.authUrl).toEqual(expect.stringContaining(first.ref));
    await subscribe(VENDOR_HYD, keyOf(2));
    expect(h.provider.plans.size).toBe(1);
    const other = await create(request(VENDOR, { recipient: { ...RECIPIENT, name: 'X' } }), KEY);
    expect(other.body.error?.code).toBe('IDEMPOTENCY_MISMATCH');
  });

  it('replays a retry whose start moved on with the clock (§7)', async () => {
    const first = await subscribe();
    // core-api asks again later with the same key: its start is its now, minutes on.
    h.clock.advance(7 * 60_000);
    const again = await create(request(VENDOR), KEY);
    expect(again.status, JSON.stringify(again.body)).toBe(201);
    expect(again.body.id).toBe(first.id);
    const [row] = await h.service.db
      .select()
      .from(billingSubscriptions)
      .where(eq(billingSubscriptions.id, first.id));
    expect(row!.startAt.getTime()).toBe(h.clock.now().getTime() - 7 * 60_000);
  });

  it('refuses GST that is not the taxable value at its rate, and callers without the permission', async () => {
    const wrong = await create(request(VENDOR, { gstPaise: '17981' }), keyOf(3));
    expect(wrong.status).toBe(422);
    expect(wrong.body.error?.code).toBe('PRICE_INVALID');
    const denied = await create(request(VENDOR), keyOf(4), 'svc-projects');
    expect(denied.status).toBe(403);
  });

  it('keeps the request when the aggregator’s answer is lost, and the same key finishes it', async () => {
    h.provider.loseAnswerNext('createSubscription');
    const lost = await create(request(VENDOR), KEY);
    expect(lost.status).toBe(503);
    // The aggregator made it and charges it before Payments knows its ref: parked.
    const [ref] = [...h.provider.subscriptions.keys()];
    expect((await h.webhook(charged(ref!, 'pay_lost_1'))).outcome).toBe('parked');
    const done = await subscribe();
    expect(done.ref).toBe(ref);
    expect(h.provider.subscriptions.size).toBe(1);
    expect(await h.services.webhooks.processPending()).toBe(1);
    expect(await allCharges()).toHaveLength(1);
  });
});

describe('the aggregator’s webhooks (P4, P5)', () => {
  it('refuses an unsigned webhook', async () => {
    const res = await h.app.inject({
      method: 'POST',
      url: '/v1/webhooks/mock',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ id: 'evt_x', type: 'subscription.charged', data: {} }),
    });
    expect(res.statusCode).toBe(401);
  });

  it('records a charge once, with its entry and invoice, and tells core-api', async () => {
    const { id, ref } = await subscribe();
    const authorised = await h.webhook({
      type: 'subscription.authenticated',
      providerSubscriptionRef: ref,
    });
    expect(authorised.outcome).toBe('processed');
    expect(await eventsOf('payments.subscription.authorised.v1')).toEqual([
      { subscriptionId: id, partyRef: VENDOR },
    ]);
    expect((await h.webhook(charged(ref, 'pay_sub_1'))).outcome).toBe('processed');
    // The same payment in another webhook (the aggregator retries): one charge.
    expect((await h.webhook(charged(ref, 'pay_sub_1'))).outcome).toBe('processed');

    const charges = await allCharges();
    expect(charges).toHaveLength(1);
    const charge = charges[0]!;
    expect([charge.amountPaise, charge.taxablePaise, charge.gstPaise]).toEqual([
      117_882n,
      99_900n,
      17_982n,
    ]);
    const lines = await h.service.db
      .select()
      .from(postings)
      .where(eq(postings.entryId, charge.entryId));
    const byAccount = Object.fromEntries(lines.map((l) => [l.accountCode, l.amountPaise]));
    expect(byAccount).toEqual({
      own_funds_at_pa: 117_882n,
      subscription_revenue: -99_900n,
      gst_output_fees_payable: -17_982n,
    });
    expect(lines.find((l) => l.accountCode === 'subscription_revenue')?.partyRef).toBe(VENDOR);

    const [invoice] = await h.service.db
      .select()
      .from(invoices)
      .where(eq(invoices.id, charge.invoiceId));
    expect(invoice).toMatchObject({
      kind: 'subscription',
      issuerGstin: HEAD,
      recipientKind: 'vendor',
      recipientRef: VENDOR,
      recipientGstin: RECIPIENT.gstin,
      recipientName: RECIPIENT.name,
      placeOfSupply: '29',
      sacCode: '998599',
      taxablePaise: 99_900n,
      cgstPaise: 8_991n,
      sgstPaise: 8_991n,
      igstPaise: 0n,
      totalPaise: 117_882n,
      entryId: charge.entryId,
      holdId: charge.id,
    });
    expect(invoice!.number).toMatch(/^SB\/\d{4}\/000001$/);
    expect(await eventsOf('payments.subscription.charged.v1')).toEqual([
      {
        subscriptionId: id,
        partyRef: VENDOR,
        chargeId: charge.id,
        invoiceId: charge.invoiceId,
        amountPaise: '117882',
        periodStart: charge.periodStart.toISOString(),
        periodEnd: charge.periodEnd.toISOString(),
      },
    ]);
    const [row] = await h.service.db
      .select()
      .from(billingSubscriptions)
      .where(eq(billingSubscriptions.id, id));
    expect(row?.status).toBe('active');

    // The subscription with its charges, as core-api reads it.
    const read = await call('GET', `/v1/subscriptions/${id}`, 'svc-core-api');
    expect(read.body).toMatchObject({ id, status: 'active', partyRef: VENDOR });
    expect(read.body.charges as unknown[]).toHaveLength(1);
  });

  it('invoices a vendor in Telangana from the platform’s registration there, else inter-state', async () => {
    h.clock.set(new Date(Date.UTC(2026, 10, 3, 6, 0)));
    const from = new Date(0);
    h.settings.rows.push(
      { key: 'brand.legal.gstin', value: TELANGANA.gstin, from, scope: 'state:36' },
      { key: 'brand.legal.address', value: TELANGANA.address, from, scope: 'state:36' },
    );
    const unregistered = (stateCode: string) => ({
      recipient: { ...RECIPIENT, gstin: null, stateCode, address: null },
    });
    const hyd = await subscribe(VENDOR_HYD, keyOf(5), unregistered('36'));
    await h.webhook(charged(hyd.ref, 'pay_hyd_1'));
    const elsewhere = await subscribe(VENDOR, keyOf(6), unregistered('27'));
    await h.webhook(charged(elsewhere.ref, 'pay_mh_1'));
    const issued = await h.service.db
      .select()
      .from(invoices)
      .where(eq(invoices.kind, 'subscription'));
    const of = (party: string) => issued.find((i) => i.recipientRef === party)!;
    expect(of(VENDOR_HYD)).toMatchObject({
      issuerGstin: TELANGANA.gstin,
      placeOfSupply: '36',
      igstPaise: 0n,
    });
    expect(of(VENDOR)).toMatchObject({
      issuerGstin: HEAD,
      placeOfSupply: '27',
      igstPaise: 17_982n,
    });
  });

  it('parks a charge while the settings cannot be read, so no charge exists without its invoice', async () => {
    const { ref } = await subscribe();
    h.clock.set(new Date(Date.UTC(2026, 10, 7, 6, 0)));
    h.settings.down = true;
    expect((await h.webhook(charged(ref, 'pay_down_1'))).outcome).toBe('parked');
    expect(await allCharges()).toHaveLength(0);
    h.settings.down = false;
    expect(await h.services.webhooks.processPending()).toBe(1);
    const [charge] = await allCharges();
    expect(charge?.invoiceId).toMatch(/^inv_/);
  });

  it('invoices a charge of another amount at what was charged, with a break for Finance', async () => {
    const { ref } = await subscribe();
    await h.webhook(charged(ref, 'pay_odd_1', '118000'));
    const [charge] = await allCharges();
    // GST taken back out at 18%: 118,000 × 1,800 / 11,800 = 18,000.
    expect([charge!.taxablePaise, charge!.gstPaise]).toEqual([100_000n, 18_000n]);
    // Charged less: the break holds the difference, as every break does (unsigned).
    const short = await subscribe(VENDOR_HYD, keyOf(8));
    await h.webhook(charged(short.ref, 'pay_odd_2', '117000'));
    const breaks = await h.service.db.select().from(reconciliationBreaks);
    expect(breaks.map((b) => [b.kind, b.amountPaise]).sort()).toEqual([
      ['AMOUNT_MISMATCH', 118n],
      ['AMOUNT_MISMATCH', 882n],
    ]);
  });

  it('halts and cancels, and the cancel route stops the aggregator once', async () => {
    const first = await subscribe();
    await h.webhook({ type: 'subscription.halted', providerSubscriptionRef: first.ref });
    expect(await eventsOf('payments.subscription.halted.v1')).toEqual([
      { subscriptionId: first.id, partyRef: VENDOR },
    ]);
    const second = await subscribe(VENDOR_HYD, keyOf(7));
    const url = `/v1/subscriptions/${second.id}/cancel`;
    expect((await call('POST', url, 'svc-core-api', {})).body).toMatchObject({
      status: 'cancelled',
    });
    expect((await call('POST', url, 'svc-core-api', {})).body).toMatchObject({
      status: 'cancelled',
    });
    expect(h.provider.cancelledSubscriptions).toEqual([second.ref]);
    await h.webhook({ type: 'subscription.cancelled', providerSubscriptionRef: second.ref });
    expect(await eventsOf('payments.subscription.cancelled.v1')).toHaveLength(1);
    // A charge that arrives after the cancellation is still recorded: the money arrived.
    await h.webhook(charged(second.ref, 'pay_late_1'));
    expect(await allCharges()).toHaveLength(1);
  });
});

describe('every charge has its invoice and reconciles with the ledger (P4)', () => {
  const REPORT = '/v1/subscriptions/reconciliation?month=2026-11';

  it('reconciles any month of charges, and the daily run raises nothing', async () => {
    let n = 100;
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.integer({ min: 1, max: 500_000 }), { minLength: 1, maxLength: 4 }),
        async (prices) => {
          await h.reset();
          h.clock.set(new Date(Date.UTC(2026, 10, 9, 6, 0)));
          for (const [i, taxable] of prices.entries()) {
            // 18% half-up, as core-api prices it.
            const gst = (BigInt(taxable) * 1800n * 2n + 10_000n) / 20_000n;
            n += 1;
            const sub = await subscribe(i % 2 ? VENDOR : VENDOR_HYD, keyOf(n), {
              taxablePaise: String(taxable),
              gstPaise: gst.toString(),
            });
            const total = (BigInt(taxable) + gst).toString();
            await h.webhook(charged(sub.ref, `pay_prop_${n}`, total));
          }
          const report = await call('GET', REPORT, 'finance-1');
          expect(report.status, JSON.stringify(report.body)).toBe(200);
          expect(report.body.reconciled).toBe(true);
          const charges = report.body.charges as { matched: boolean }[];
          expect(charges).toHaveLength(prices.length);
          expect(charges.every((c) => c.matched)).toBe(true);
          const totals = report.body.totals as Record<string, string>;
          expect(totals.charged).toBe(totals.invoiced);
          expect(totals.charged).toBe(totals.posted);
          expect(await trialBalance(h.service.db)).toBe(0n);
          return true;
        },
      ),
      { numRuns: 6 },
    );
    h.clock.set(new Date(Date.UTC(2026, 10, 12, 6, 0)));
    const run = await call('POST', '/v1/reconciliation/run', 'finance-1', {
      runDate: '2026-11-10',
    });
    expect(run.body, JSON.stringify(run.body)).toMatchObject({ breaksFound: 0 });
  });

  it('posts the aggregator’s fee on a charge from {Brand}’s own takings, never escrow', async () => {
    const { ref } = await subscribe();
    h.clock.set(new Date(Date.UTC(2026, 10, 16, 6, 0)));
    await h.webhook(charged(ref, 'pay_fee_1'));
    h.provider.reports.set('2026-11-16', [
      {
        type: 'payment',
        providerRef: 'pay_fee_1',
        amountPaise: 117_882n,
        feePaise: 2_358n,
        taxPaise: 424n,
        occurredAt: h.clock.now(),
      },
    ]);
    h.clock.set(new Date(Date.UTC(2026, 10, 17, 6, 0)));
    const imported = await call('POST', '/v1/settlement-reports/import', 'finance-1', {
      reportDate: '2026-11-16',
    });
    expect(imported.status, JSON.stringify(imported.body)).toBe(200);
    expect(await balance(h, 'pa_fees_expense')).toBe(2_358n);
    expect(await balance(h, 'itc_receivable')).toBe(424n);
    expect(await balance(h, 'own_funds_at_pa')).toBe(117_882n - 2_782n);
    // Escrow is untouched: the charge never was customer money (U13).
    expect(await balance(h, 'funds_at_pa')).toBe(0n);
    expect(await trialBalance(h.service.db)).toBe(0n);
    const run = await call('POST', '/v1/reconciliation/run', 'finance-1', {
      runDate: '2026-11-16',
    });
    expect(run.body, JSON.stringify(run.body)).toMatchObject({ breaksFound: 0 });
  });

  it('raises a charge whose entry is not there', async () => {
    const { ref } = await subscribe();
    h.clock.set(new Date(Date.UTC(2026, 10, 13, 6, 0)));
    await h.webhook(charged(ref, 'pay_bad_1'));
    // A charge row that lost its entry (impossible while P4's transaction stands): simulated.
    const [charge] = await allCharges();
    await h.service.db
      .update(billingCharges)
      .set({ entryId: 'je_01M4T00000000000000000NONE' })
      .where(eq(billingCharges.id, charge!.id));
    expect((await call('GET', REPORT, 'finance-1')).body.reconciled).toBe(false);
    h.clock.set(new Date(Date.UTC(2026, 10, 15, 6, 0)));
    await call('POST', '/v1/reconciliation/run', 'finance-1', { runDate: '2026-11-14' });
    const breaks = await h.service.db
      .select()
      .from(reconciliationBreaks)
      .where(eq(reconciliationBreaks.kind, 'SUBSCRIPTION_UNMATCHED'));
    expect(breaks).toHaveLength(1);
    // Entries for subscription charges are keyed by the aggregator's payment.
    const entries = await h.service.db
      .select()
      .from(journalEntries)
      .where(like(journalEntries.idempotencyKey, 'subscription_charge:%'));
    expect(entries).toHaveLength(1);
  });
});
