// A project's monthly workspace fee at Payments (docs/design/project-billing.md §2, B1, B4, D8):
// the subscription names its project and asks the aggregator for the cap's charges only; each
// charge is a `subscription` invoice worded as the project's fee with the same entry as Pro's; the
// subscription completes at its cap, a charge past it is recorded with a break, and the month
// reconciles with Pro's charges beside.
import fc from 'fast-check';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  billingCharges,
  billingSubscriptions,
  invoices,
  postings,
  reconciliationBreaks,
} from '../src/db/schema';
import { chargesAgainstCap, chargeEntry } from '../src/billing/rules';
import { trialBalance } from '../src/ledger/journal';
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
const PROJECT = 'prj_01M4T0000000000000000PRJ01';
/** ₹20,000 a month and its 18%: ₹3,600; ₹23,600 charged. */
const FEE = { taxablePaise: '2000000', gstRateBps: 1800, gstPaise: '360000' };
const RECIPIENT = {
  name: 'Sharma Interiors',
  gstin: '29ABCDE1234F1Z5',
  stateCode: '29',
  address: '14 Old Madras Road, Bengaluru, KA 560016',
};
const keyOf = (n: number) => `7c1f3c4e-1a2b-4c3d-8e9f-${String(n).padStart(12, '0')}`;

type Body = Record<string, unknown> & { error?: { code: string } };

async function create(body: object, key: string) {
  const res = await h.app.inject({
    method: 'POST',
    url: '/v1/subscriptions',
    headers: { authorization: 'Bearer svc-core-api', 'idempotency-key': key },
    payload: body as Record<string, unknown>,
  });
  return { status: res.statusCode, body: res.json() as Body };
}

const projectFee = (overrides: Record<string, unknown> = {}) => ({
  partyRef: VENDOR,
  ...FEE,
  recipient: RECIPIENT,
  startAt: h.clock.now().toISOString(),
  purpose: 'project_fee',
  subjectRef: PROJECT,
  maxCharges: 2,
  ...overrides,
});

async function subscribe(key = keyOf(1), overrides: Record<string, unknown> = {}) {
  const res = await create(projectFee(overrides), key);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  const [row] = await h.service.db
    .select()
    .from(billingSubscriptions)
    .where(eq(billingSubscriptions.id, res.body.id as string));
  return row!;
}

function charged(ref: string, paymentRef: string, amountPaise = '2360000') {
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

describe('the cap’s rule (B1)', () => {
  it('completes at the most charges and flags one past them', () => {
    expect(chargesAgainstCap(1, 2)).toBe('more');
    expect(chargesAgainstCap(2, 2)).toBe('complete');
    expect(chargesAgainstCap(3, 2)).toBe('over');
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 120 }), fc.integer({ min: 1, max: 200 }), (max, n) => {
        const against = chargesAgainstCap(n, max);
        expect(against === 'over').toBe(n > max);
        expect(against === 'complete').toBe(n === max);
      }),
    );
  });

  it('posts a project’s fee to the same accounts as Pro’s, in its own words', () => {
    const entry = chargeEntry({
      chargeId: 'bch_1',
      purpose: 'project_fee',
      partyRef: VENDOR,
      providerPaymentRef: 'pay_1',
      taxablePaise: 2_000_000n,
      gstPaise: 360_000n,
      createdBy: 'test',
    });
    expect(entry.description).toContain('Project workspace fee');
    expect(entry.lines.map((l) => l.account)).toEqual([
      'own_funds_at_pa',
      'subscription_revenue',
      'gst_output_fees_payable',
    ]);
  });
});

describe('a project’s fee at Payments (Postgres)', () => {
  it('names its project and asks the aggregator for the cap’s charges only', async () => {
    const row = await subscribe();
    expect(row).toMatchObject({ purpose: 'project_fee', subjectRef: PROJECT, maxCharges: 2 });
    expect(h.provider.subscriptions.get(row.providerSubscriptionRef!)?.totalCount).toBe(2);
    // The same key answers the same subscription; another body is refused.
    expect((await create(projectFee(), keyOf(1))).body.id).toBe(row.id);
    expect((await create(projectFee({ maxCharges: 3 }), keyOf(1))).body.error?.code).toBe(
      'IDEMPOTENCY_MISMATCH',
    );
    // A project fee names its project; Pro's names none.
    const unnamed = await create(projectFee({ subjectRef: undefined }), keyOf(2));
    expect(unnamed.body.error?.code).toBe('SUBJECT_INVALID');
    const read = await h.app.inject({
      method: 'GET',
      url: `/v1/subscriptions/${row.id}`,
      headers: { authorization: 'Bearer svc-core-api' },
    });
    expect(read.json()).toMatchObject({
      purpose: 'project_fee',
      subjectRef: PROJECT,
      maxCharges: 2,
    });
  });

  it('invoices each charge as the project’s fee, completes at the cap, and flags one past it', async () => {
    const row = await subscribe();
    const ref = row.providerSubscriptionRef!;
    h.clock.set(new Date(Date.UTC(2026, 10, 5, 6, 0)));
    expect((await h.webhook(charged(ref, 'pay_pf_1'))).outcome).toBe('processed');
    const [first] = await h.service.db.select().from(billingCharges);
    const [invoice] = await h.service.db
      .select()
      .from(invoices)
      .where(eq(invoices.id, first!.invoiceId));
    expect(invoice).toMatchObject({
      kind: 'subscription',
      description: `Project workspace fee (${PROJECT})`,
      recipientRef: VENDOR,
      taxablePaise: 2_000_000n,
      totalPaise: 2_360_000n,
      cgstPaise: 180_000n,
      sgstPaise: 180_000n,
    });
    const lines = await h.service.db
      .select()
      .from(postings)
      .where(eq(postings.entryId, first!.entryId));
    expect(Object.fromEntries(lines.map((l) => [l.accountCode, l.amountPaise]))).toEqual({
      own_funds_at_pa: 2_360_000n,
      subscription_revenue: -2_000_000n,
      gst_output_fees_payable: -360_000n,
    });

    h.clock.set(new Date(Date.UTC(2026, 10, 20, 6, 0)));
    await h.webhook(charged(ref, 'pay_pf_2'));
    // The same payment again: once.
    await h.webhook(charged(ref, 'pay_pf_2'));
    const [done] = await h.service.db
      .select()
      .from(billingSubscriptions)
      .where(eq(billingSubscriptions.id, row.id));
    expect(done?.status).toBe('completed');
    expect(await h.service.db.select().from(reconciliationBreaks)).toHaveLength(0);

    // The aggregator charges past the cap (a fault): recorded, with a break for Finance.
    await h.webhook(charged(ref, 'pay_pf_3'));
    expect(await h.service.db.select().from(billingCharges)).toHaveLength(3);
    const breaks = await h.service.db.select().from(reconciliationBreaks);
    expect(breaks.map((b) => [b.kind, b.amountPaise])).toEqual([['CHARGE_OVER_CAP', 2_360_000n]]);

    // The month reconciles: every charge with its entry and invoice, Pro's beside.
    const pro = await subscribe(keyOf(9), {
      purpose: undefined,
      subjectRef: undefined,
      maxCharges: undefined,
      taxablePaise: '99900',
      gstPaise: '17982',
    });
    expect(pro).toMatchObject({ purpose: 'pro_plan', subjectRef: null, maxCharges: 120 });
    await h.webhook(charged(pro.providerSubscriptionRef!, 'pay_pro_1', '117882'));
    const report = await h.app.inject({
      method: 'GET',
      url: '/v1/subscriptions/reconciliation?month=2026-11',
      headers: { authorization: 'Bearer finance-1' },
    });
    const body = report.json() as { reconciled: boolean; charges: unknown[] };
    expect(body.charges).toHaveLength(4);
    expect(body.reconciled).toBe(true);
    expect(await trialBalance(h.service.db)).toBe(0n);
  });
});
