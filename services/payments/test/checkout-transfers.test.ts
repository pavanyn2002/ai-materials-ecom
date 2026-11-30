// A material checkout paid by the buyer's own bank transfer (docs/design/material-bank-transfer.md
// T1, T7 to T12; plan TD-13): one virtual account for the checkout's intent with a hold per
// seller order, its own window, one credit funding every hold or none, the excess, a short credit,
// a second payment and a credit after a cancel returned to the account that sent it, a repeated
// webhook and an unknown account changing nothing, and the credits listed with what became of
// each. The ledger balances after every test.
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  bankTransferCredits,
  holds,
  journalEntries,
  outboxEvents,
  paymentIntents,
  reconciliationBreaks,
  refunds,
} from '../src/db/schema';
import { trialBalance } from '../src/ledger/journal';
import { eventTypes } from './fixtures';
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

const ORDER_A = 'mto_01M4T000000000000000000BA1';
const ORDER_B = 'mto_01M4T000000000000000000BB1';
const CHECKOUT = 'chk_01M4T000000000000000000BC1';
/** Seller A's part ₹14,495.12 (₹100 of it {Brand}'s promotion); seller B's ₹12,135.12. */
const SHARE_A = 1_449_512n;
const SHARE_B = 1_213_512n;
const PROMO = 10_000n;
const TOTAL = SHARE_A + SHARE_B - PROMO;
const DAY_MS = 24 * 3_600_000;

const commerce = () => h.client('svc-commerce');
type Key = ReturnType<typeof randomUUID>;
const open = (key: Key = randomUUID(), purposeRef = CHECKOUT, orders = [ORDER_A, ORDER_B]) =>
  commerce().POST('/v1/payment-intents', {
    params: { header: { 'idempotency-key': key } },
    body: {
      customerRef: CUSTOMER,
      purpose: 'order',
      purposeRef,
      amountPaise: String(TOTAL),
      method: 'bank_transfer',
      expiresAt: new Date(h.clock.now().getTime() + DAY_MS).toISOString(),
      shares: [
        { purposeRef: orders[0]!, amountPaise: String(SHARE_A), contributionPaise: String(PROMO) },
        { purposeRef: orders[1]!, amountPaise: String(SHARE_B) },
      ],
    },
  });

async function opened(key?: Key) {
  const res = await open(key);
  expect(res.response.status, JSON.stringify(res.error)).toBe(201);
  return res.data!;
}

let credits = 0;
/** The buyer's transfer reaching the checkout's account, as the aggregator reports it. */
async function credit(vaRef: string, amountPaise: bigint, eventId?: string) {
  credits += 1;
  const providerPaymentRef = `pay_chk_${credits}`;
  const sent = await h.webhook(
    {
      type: 'virtual_account.credited',
      providerVaRef: vaRef,
      providerPaymentRef,
      amountPaise: String(amountPaise),
    },
    eventId ? { eventId } : {},
  );
  return { ...sent, providerPaymentRef };
}

const holdRow = async (id: string) =>
  (await h.service.db.select().from(holds).where(eq(holds.id, id)))[0]!;
const intentRow = async (id: string) =>
  (await h.service.db.select().from(paymentIntents).where(eq(paymentIntents.id, id)))[0]!;
const returnsOf = (holdId: string) =>
  h.service.db.select().from(refunds).where(eq(refunds.holdId, holdId));
const breaks = () => h.service.db.select().from(reconciliationBreaks);
const creditsOf = (intentId: string, token = 'svc-commerce') =>
  h.client(token).GET('/v1/payment-intents/{intentId}/credits', {
    params: { path: { intentId } },
  });

describe('a buyer’s transfer for a checkout (T1)', () => {
  it('opens one account with a hold per seller order, in its own window, and replays by key', async () => {
    const key = randomUUID();
    const first = await opened(key);
    expect(first.intent.methodRequested).toBe('bank_transfer');
    expect(first.intent.checkout).toMatchObject({
      kind: 'bank_transfer',
      vaRef: first.intent.providerOrderRef,
      amountPaise: String(TOTAL),
    });
    expect(first.holds.map((x) => [x.purposeRef, x.amount.amountPaise, x.status])).toEqual([
      [ORDER_A, String(SHARE_A), 'requested'],
      [ORDER_B, String(SHARE_B), 'requested'],
    ]);
    // The checkout's own day, not the milestone's 72 hours nor a card's 30 minutes.
    expect(Date.parse(first.intent.expiresAt) - h.clock.now().getTime()).toBe(DAY_MS);
    expect(h.provider.virtualAccounts.size).toBe(1);
    const again = await opened(key);
    expect(again.intent.id).toBe(first.intent.id);
    expect(h.provider.virtualAccounts.size).toBe(1);
  });

  it('funds a milestone’s transfer with its holdback as two holds (core-api defect-holdback.md H2)', async () => {
    const MILESTONE = 'pms_01M4T00000000000000000BT01';
    const HOLDBACK = 'pdh_01M4T00000000000000000BT01';
    const res = await commerce().POST('/v1/payment-intents', {
      params: { header: { 'idempotency-key': randomUUID() } },
      body: {
        customerRef: CUSTOMER,
        purpose: 'milestone',
        purposeRef: MILESTONE,
        amountPaise: String(SHARE_A + SHARE_B),
        method: 'bank_transfer',
        shares: [
          { purposeRef: MILESTONE, amountPaise: String(SHARE_A) },
          { purposeRef: HOLDBACK, amountPaise: String(SHARE_B) },
        ],
      },
    });
    expect(res.response.status, JSON.stringify(res.error)).toBe(201);
    const opened = res.data!;
    expect(opened.holds.map((x) => [x.purposeRef, x.amount.amountPaise])).toEqual([
      [MILESTONE, String(SHARE_A)],
      [HOLDBACK, String(SHARE_B)],
    ]);
    await credit(opened.intent.providerOrderRef, SHARE_A + SHARE_B);
    for (const hold of opened.holds) {
      const row = await holdRow(hold.id);
      expect(row.status).toBe('held');
      expect(row.purpose).toBe('milestone');
    }
  });

  it('opens nothing when the aggregator cannot open the account (T10)', async () => {
    h.provider.failNext('createVirtualAccount');
    const res = await open();
    expect(res.response.status).toBe(503);
    expect(res.error?.error.code).toBe('PROVIDER_UNAVAILABLE');
    expect(await h.service.db.select().from(holds)).toHaveLength(0);
    expect(await h.service.db.select().from(paymentIntents)).toHaveLength(0);
  });
});

describe('credits (T7, T8)', () => {
  it('funds every part from one exact credit, with each hold’s held event', async () => {
    const data = await opened();
    const sent = await credit(data.intent.providerOrderRef, TOTAL);
    expect(sent.outcome).toBe('processed');
    const [a, b] = await Promise.all(data.holds.map((x) => holdRow(x.id)));
    expect([a!.status, a!.amountPaise, a!.contributionPaise]).toEqual(['held', SHARE_A, PROMO]);
    expect([b!.status, b!.amountPaise]).toEqual(['held', SHARE_B]);
    expect(await intentRow(data.intent.id)).toMatchObject({
      status: 'captured',
      paidPaise: TOTAL,
      method: 'bank_transfer',
    });
    const types = await eventTypes(h);
    expect(types.filter((t) => t === 'payments.hold.held.v1')).toHaveLength(2);
    expect(await returnsOf(data.intent.holdId)).toHaveLength(0);
  });

  it('keeps the amount of an excess credit and returns the rest to its account', async () => {
    const data = await opened();
    await credit(data.intent.providerOrderRef, TOTAL + 50_000n);
    expect((await holdRow(data.holds[0]!.id)).status).toBe('held');
    expect((await returnsOf(data.intent.holdId)).map((r) => [r.reason, r.amountPaise])).toEqual([
      ['bank_transfer_excess', 50_000n],
    ]);
    const listed = await creditsOf(data.intent.id);
    expect(listed.data?.credits.map((c) => [c.outcome, c.applied.amountPaise])).toEqual([
      ['excess', String(TOTAL)],
    ]);
    expect(listed.data?.credits[0]?.refund).toMatchObject({ amount: { amountPaise: '50000' } });
  });

  it('returns a short credit at once and keeps the account open for the whole amount', async () => {
    const data = await opened();
    await credit(data.intent.providerOrderRef, TOTAL - 1n);
    expect((await holdRow(data.holds[1]!.id)).status).toBe('requested');
    expect(await intentRow(data.intent.id)).toMatchObject({
      status: 'created',
      lastFailureCode: 'bank_transfer_short',
    });
    h.clock.advance(60_000);
    await credit(data.intent.providerOrderRef, TOTAL);
    expect((await holdRow(data.holds[1]!.id)).status).toBe('held');
    const listed = await creditsOf(data.intent.id);
    expect(listed.data?.credits.map((c) => c.outcome)).toEqual(['short', 'funded']);
    expect(listed.data?.credits[0]?.refund).toMatchObject({
      amount: { amountPaise: String(TOTAL - 1n) },
      reason: 'bank_transfer_short',
    });
    expect(listed.data?.credits[1]?.refund).toBeNull();
    // FG-10 H8: the customer is told the short payment goes back, and why; never the account.
    const returned = (
      await h.service.db
        .select()
        .from(outboxEvents)
        .where(eq(outboxEvents.type, 'payments.payment.returned.v1'))
    ).map((e) => (e.envelope as { data: Record<string, unknown> }).data);
    expect(returned).toEqual([
      expect.objectContaining({
        holdId: data.intent.holdId,
        amountPaise: String(TOTAL - 1n),
        reason: 'bank_transfer_short',
        purpose: 'order',
      }),
    ]);
  });

  it('returns a second payment in full with a break, and records one webhook once', async () => {
    const data = await opened();
    const first = await credit(data.intent.providerOrderRef, TOTAL, 'evt_chk_once');
    const replay = await h.webhook(
      {
        type: 'virtual_account.credited',
        providerVaRef: data.intent.providerOrderRef,
        providerPaymentRef: first.providerPaymentRef,
        amountPaise: String(TOTAL),
      },
      { eventId: 'evt_chk_once' },
    );
    expect(replay.outcome).toBe('duplicate');
    // The same payment under another event id is still one credit.
    await h.webhook({
      type: 'virtual_account.credited',
      providerVaRef: data.intent.providerOrderRef,
      providerPaymentRef: first.providerPaymentRef,
      amountPaise: String(TOTAL),
    });
    expect(
      await h.service.db
        .select()
        .from(bankTransferCredits)
        .where(eq(bankTransferCredits.intentId, data.intent.id)),
    ).toHaveLength(1);
    h.clock.advance(60_000);
    await credit(data.intent.providerOrderRef, TOTAL);
    expect((await breaks()).map((b) => b.kind)).toEqual(['DUPLICATE_PAYMENT']);
    expect((await returnsOf(data.intent.holdId)).map((r) => r.reason)).toEqual([
      'duplicate_payment',
    ]);
    const listed = await creditsOf(data.intent.id);
    expect(listed.data?.credits.map((c) => c.outcome)).toEqual(['funded', 'duplicate']);
  });

  it('returns a credit after the buyer cancelled in full, and funds nothing (T9)', async () => {
    const data = await opened();
    const cancelled = await commerce().POST('/v1/payment-intents/{intentId}/cancel', {
      params: { path: { intentId: data.intent.id } },
    });
    expect(cancelled.data?.status).toBe('expired');
    await credit(data.intent.providerOrderRef, TOTAL);
    expect((await holdRow(data.holds[0]!.id)).status).toBe('void');
    expect((await breaks()).map((b) => b.kind)).toEqual(['LATE_PAYMENT']);
    const listed = await creditsOf(data.intent.id);
    expect(listed.data?.credits.map((c) => [c.outcome, c.applied.amountPaise])).toEqual([
      ['late', '0'],
    ]);
  });
});

describe('the account a credit names (T11)', () => {
  it('parks a credit to an account it does not know: nothing is posted or funded', async () => {
    await opened();
    const entries = (await h.service.db.select().from(journalEntries)).length;
    const sent = await credit('va_unknown_000000000000001', TOTAL);
    expect(sent.outcome).toBe('parked');
    expect(await h.service.db.select().from(bankTransferCredits)).toHaveLength(0);
    expect(await h.service.db.select().from(journalEntries)).toHaveLength(entries);
  });

  it('funds only the checkout whose account the credit reached', async () => {
    const mine = await opened();
    const theirs = await open(randomUUID(), 'chk_01M4T000000000000000000BC2', [
      'mto_01M4T000000000000000000BA2',
      'mto_01M4T000000000000000000BB2',
    ]);
    await credit(theirs.data!.intent.providerOrderRef, TOTAL);
    expect((await holdRow(mine.holds[0]!.id)).status).toBe('requested');
    expect((await holdRow(theirs.data!.holds[0]!.id)).status).toBe('held');
  });
});

describe('the credits route (T12)', () => {
  it('answers the intent’s customer and a service, and 404 to another customer', async () => {
    const data = await opened();
    await credit(data.intent.providerOrderRef, TOTAL);
    const own = await creditsOf(data.intent.id, 'customer');
    expect(own.response.status, JSON.stringify(own.error)).toBe(200);
    expect(own.data?.credits).toHaveLength(1);
    expect(own.data?.credits[0]).toMatchObject({
      outcome: 'funded',
      amount: { amountPaise: String(TOTAL) },
      applied: { amountPaise: String(TOTAL) },
      refund: null,
    });
    expect((await creditsOf(data.intent.id, 'other-customer')).response.status).toBe(404);
    expect((await creditsOf('pi_01M4T0000000000000000NONE1')).response.status).toBe(404);
  });
});
