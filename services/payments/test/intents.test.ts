import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { holds, paymentIntents, providerEvents, reconciliationBreaks } from '../src/db/schema';
import { startPaymentJobs } from '../src/jobs';
import { trialBalance } from '../src/ledger/journal';
import { balance, eventTypes, fundedHold, openIntent, refundHold } from './fixtures';
import { CUSTOMER, OTHER_CUSTOMER, startHarness, type Harness } from './harness';

let h: Harness;

const holdStatus = async (id: string) =>
  (await h.service.db.select().from(holds).where(eq(holds.id, id)))[0]?.status;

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
  // I7: whatever a test did, the books still balance.
  expect(await trialBalance(h.service.db)).toBe(0n);
});

describe('payment intents', () => {
  it('opens a requested hold and an aggregator order; a retry with the same key replays it', async () => {
    const key = randomUUID();
    const first = await openIntent(h, { key });
    expect(first.hold).toMatchObject({ status: 'requested', customerRef: CUSTOMER });
    expect(first.intent).toMatchObject({ status: 'created', provider: 'mock' });
    expect(first.intent.checkout).toMatchObject({ orderRef: first.intent.providerOrderRef });

    const again = await openIntent(h, { key });
    expect(again.intent.id).toBe(first.intent.id);
    expect(await h.service.db.select().from(holds)).toHaveLength(1);

    const changed = await h.client('svc-commerce').POST('/v1/payment-intents', {
      params: { header: { 'idempotency-key': key } },
      body: { customerRef: CUSTOMER, purpose: 'order', purposeRef: 'ord_1', amountPaise: '1' },
    });
    expect(changed.error?.error.code).toBe('IDEMPOTENCY_MISMATCH');

    // Quick jobs (R1-25) hold their full price under their own purpose.
    const job = await h.client('svc-commerce').POST('/v1/payment-intents', {
      params: { header: { 'idempotency-key': randomUUID() } },
      body: { customerRef: CUSTOMER, purpose: 'quick_job', purposeRef: 'qjb_1', amountPaise: '9' },
    });
    expect(job.data?.hold).toMatchObject({ purpose: 'quick_job', purposeRef: 'qjb_1' });
  });

  it('lapses when core-api says, within the bounds, and a retry with another end replays', async () => {
    const now = h.clock.now().getTime();
    const key = randomUUID();
    const body = (minutes: number) => ({
      customerRef: CUSTOMER,
      purpose: 'order' as const,
      purposeRef: 'ord_window',
      amountPaise: '500',
      expiresAt: new Date(now + minutes * 60_000).toISOString(),
    });
    const post = (minutes: number, k = key) =>
      h.client('svc-commerce').POST('/v1/payment-intents', {
        params: { header: { 'idempotency-key': k } },
        body: body(minutes),
      });
    const made = await post(45);
    expect(made.response.status).toBe(201);
    expect(made.data!.intent.expiresAt).toBe(new Date(now + 45 * 60_000).toISOString());
    // configuration.md S3: the end is not part of the request, so a retry replays.
    expect((await post(46)).data!.intent.id).toBe(made.data!.intent.id);
    expect((await post(2, randomUUID())).error?.error.code).toBe('EXPIRY_INVALID');
    expect((await post(25 * 60, randomUUID())).error?.error.code).toBe('EXPIRY_INVALID');
  });

  it('needs an idempotency key, a service caller and a positive amount', async () => {
    const body = {
      customerRef: CUSTOMER,
      purpose: 'order' as const,
      purposeRef: 'o',
      amountPaise: '5',
    };
    const noKey = await h.app.inject({
      method: 'POST',
      url: '/v1/payment-intents',
      headers: { authorization: 'Bearer svc-commerce' },
      payload: body,
    });
    expect(noKey.statusCode).toBe(400);
    const asCustomer = await h.client('customer').POST('/v1/payment-intents', {
      params: { header: { 'idempotency-key': randomUUID() } },
      body,
    });
    expect(asCustomer.response.status).toBe(403);
    const zero = await h.client('svc-commerce').POST('/v1/payment-intents', {
      params: { header: { 'idempotency-key': randomUUID() } },
      body: { ...body, amountPaise: '0' },
    });
    expect(zero.response.status).toBe(400);
  });

  it('creates nothing when the aggregator is down', async () => {
    h.provider.failNext('createOrder');
    const res = await h.client('svc-commerce').POST('/v1/payment-intents', {
      params: { header: { 'idempotency-key': randomUUID() } },
      body: { customerRef: CUSTOMER, purpose: 'order', purposeRef: 'o', amountPaise: '5' },
    });
    expect(res.error?.error.code).toBe('PROVIDER_UNAVAILABLE');
    expect(res.response.status).toBe(503);
    expect(await h.service.db.select().from(holds)).toHaveLength(0);
  });

  it('expires unpaid intents and voids their holds', async () => {
    const { intent, hold } = await openIntent(h);
    expect(await h.services.intents.expireDue()).toBe(0);
    h.clock.advance(31 * 60_000);
    expect(await h.services.intents.expireDue()).toBe(1);
    const [voided] = await h.service.db.select().from(holds).where(eq(holds.id, hold.id));
    expect(voided?.status).toBe('void');
    const [expired] = await h.service.db
      .select()
      .from(paymentIntents)
      .where(eq(paymentIntents.id, intent.id));
    expect(expired?.status).toBe('expired');
    expect(await eventTypes(h)).toEqual(['payments.intent.expired.v1']);
  });
  it('runs the expiry sweep in the background until stopped', async () => {
    const { hold } = await openIntent(h);
    h.clock.advance(31 * 60_000);
    const errors: unknown[] = [];
    const jobs = startPaymentJobs({
      services: h.services,
      intervalMs: 50,
      onError: (e) => errors.push(e),
    });
    try {
      await vi.waitFor(async () => expect((await holdStatus(hold.id)) ?? '').toBe('void'), {
        timeout: 5_000,
      });
    } finally {
      await jobs.stop();
    }
    expect(errors).toEqual([]);
  });
});

describe('capture (F1)', () => {
  it('funds the hold, posts F1 and emits captured and held', async () => {
    const { intent, hold } = await fundedHold(h, 1_180_000n);
    const res = await h.client('customer').GET('/v1/holds/{holdId}', {
      params: { path: { holdId: hold.id } },
    });
    expect(res.data).toMatchObject({ status: 'held', amount: { amountPaise: '1180000' } });
    expect(await balance(h, 'funds_at_pa')).toBe(1_180_000n);
    expect(await balance(h, 'customer_holds', CUSTOMER)).toBe(1_180_000n);
    expect(await eventTypes(h)).toEqual([
      'payments.entry.posted.v1',
      'payments.payment.captured.v1',
      'payments.hold.held.v1',
    ]);
    const read = await h.client('customer').GET('/v1/payment-intents/{intentId}', {
      params: { path: { intentId: intent.id } },
    });
    expect(read.data).toMatchObject({ status: 'captured', captured: { amountPaise: '1180000' } });
  });

  it('ignores a redelivered webhook and a second event for the same payment', async () => {
    const { intent } = await openIntent(h, { amountPaise: 500n });
    const captured = {
      type: 'payment.captured' as const,
      providerOrderRef: intent.providerOrderRef,
      providerPaymentRef: 'pay_same',
      amountPaise: '500',
    };
    expect((await h.webhook(captured, { eventId: 'evt_a' })).outcome).toBe('processed');
    expect((await h.webhook(captured, { eventId: 'evt_a' })).outcome).toBe('duplicate');
    expect((await h.webhook(captured, { eventId: 'evt_b' })).outcome).toBe('processed');
    expect(await balance(h, 'funds_at_pa')).toBe(500n);
  });

  it('posts what was captured and opens a break when it differs from the intent', async () => {
    const { intent, hold } = await openIntent(h, { amountPaise: 1_000n });
    await h.webhook({
      type: 'payment.captured',
      providerOrderRef: intent.providerOrderRef,
      providerPaymentRef: 'pay_short',
      amountPaise: '900',
    });
    const [funded] = await h.service.db.select().from(holds).where(eq(holds.id, hold.id));
    expect(funded).toMatchObject({ status: 'held', amountPaise: 900n });
    const breaks = await h.service.db.select().from(reconciliationBreaks);
    expect(breaks).toEqual([
      expect.objectContaining({ kind: 'AMOUNT_MISMATCH', amountPaise: 100n, holdId: hold.id }),
    ]);
  });

  it('refunds a duplicate payment straight away and leaves the hold alone', async () => {
    const { intent, hold } = await fundedHold(h, 2_000n);
    await h.webhook({
      type: 'payment.captured',
      providerOrderRef: intent.providerOrderRef,
      providerPaymentRef: 'pay_twice',
      amountPaise: '2000',
    });
    const detail = await h.client('support').GET('/v1/holds/{holdId}', {
      params: { path: { holdId: hold.id } },
    });
    expect(detail.data?.status).toBe('held');
    expect(detail.data?.refunds).toEqual([
      expect.objectContaining({
        kind: 'excess_payment',
        status: 'instructed',
        reason: 'duplicate_payment',
      }),
    ]);
    expect(await balance(h, 'customer_holds', CUSTOMER)).toBe(2_000n);
    expect(await balance(h, 'refunds_payable', CUSTOMER)).toBe(2_000n);
    const [found] = await h.service.db.select().from(reconciliationBreaks);
    expect(found?.kind).toBe('DUPLICATE_PAYMENT');
  });

  it('refunds a payment that arrives after the intent expired', async () => {
    const { intent } = await openIntent(h, { amountPaise: 700n });
    h.clock.advance(31 * 60_000);
    await h.services.intents.expireDue();
    await h.webhook({
      type: 'payment.captured',
      providerOrderRef: intent.providerOrderRef,
      providerPaymentRef: 'pay_late',
      amountPaise: '700',
    });
    const [found] = await h.service.db.select().from(reconciliationBreaks);
    expect(found?.kind).toBe('LATE_PAYMENT');
    expect(await balance(h, 'refunds_payable', CUSTOMER)).toBe(700n);
  });

  it('records a failed attempt and lets the customer try again', async () => {
    const { intent } = await openIntent(h);
    await h.webhook({
      type: 'payment.failed',
      providerOrderRef: intent.providerOrderRef,
      providerPaymentRef: 'pay_declined',
      failureCode: 'card_declined',
    });
    const read = await h.client('svc-commerce').GET('/v1/payment-intents/{intentId}', {
      params: { path: { intentId: intent.id } },
    });
    expect(read.data).toMatchObject({ status: 'created', lastFailureCode: 'card_declined' });
  });
});

describe('webhook endpoint', () => {
  const event = {
    type: 'payment.failed' as const,
    providerOrderRef: 'order_x',
    providerPaymentRef: 'pay_x',
    failureCode: 'x',
  };

  it('refuses bad signatures, stale timestamps and unknown providers', async () => {
    const signed = h.provider.webhook(event, { at: h.clock.now() });
    const tampered = await h.app.inject({
      method: 'POST',
      url: '/v1/webhooks/mock',
      headers: signed.headers,
      payload: signed.body.replace('order_x', 'order_y'),
    });
    expect(tampered.statusCode).toBe(401);
    expect(tampered.json().error.code).toBe('WEBHOOK_SIGNATURE_INVALID');

    const unsigned = await h.app.inject({
      method: 'POST',
      url: '/v1/webhooks/mock',
      headers: { 'content-type': 'application/json' },
      payload: signed.body,
    });
    expect(unsigned.statusCode).toBe(401);

    const stale = await h.webhook(event, { at: new Date(h.clock.now().getTime() - 10 * 60_000) });
    expect(stale.status).toBe(401);

    const other = await h.app.inject({
      method: 'POST',
      url: '/v1/webhooks/stripe',
      headers: signed.headers,
      payload: signed.body,
    });
    expect(other.statusCode).toBe(404);
    expect(await h.service.db.select().from(providerEvents)).toHaveLength(0);
  });

  it('parks events about orders it has not seen and retries them', async () => {
    const parked = await h.webhook(event);
    expect(parked).toMatchObject({ status: 200, outcome: 'parked' });
    expect(await h.services.webhooks.processPending()).toBe(0);
    const [stored] = await h.service.db.select().from(providerEvents);
    expect(stored).toMatchObject({ attempts: 2, processedAt: null });
    expect(stored?.processingError).toMatch(/order_x/);
  });

  it('acknowledges event types the ledger does not act on', async () => {
    const res = await h.webhook({ type: 'ignored', rawType: 'order.notification' });
    expect(res.outcome).toBe('processed');
  });
});

describe('access', () => {
  it('lets customers read only their own holds, intents and summary', async () => {
    const { intent, hold } = await fundedHold(h, 1_000n);
    const own = await h.client('customer').GET('/v1/customers/{customerRef}/summary', {
      params: { path: { customerRef: CUSTOMER } },
    });
    expect(own.data).toMatchObject({ heldPaise: '1000', refundingPaise: '0' });
    expect(own.data?.holds).toHaveLength(1);

    const stranger = h.client('other-customer');
    const asStranger = [
      await stranger.GET('/v1/holds/{holdId}', { params: { path: { holdId: hold.id } } }),
      await stranger.GET('/v1/payment-intents/{intentId}', {
        params: { path: { intentId: intent.id } },
      }),
      await stranger.GET('/v1/customers/{customerRef}/summary', {
        params: { path: { customerRef: CUSTOMER } },
      }),
    ];
    expect(asStranger.map((r) => r.response.status)).toEqual([404, 404, 404]);
  });

  it('gives core-api the statement, each refund with its hold (TF-UI-11)', async () => {
    const older = await fundedHold(h, 1_000n);
    h.clock.advance(60_000);
    const newer = await fundedHold(h, 2_500n);
    h.clock.advance(60_000);
    // Paid only after it lapsed: its hold stays void, and the money goes back as an excess payment.
    const lapsed = await openIntent(h, { amountPaise: 700n });
    h.clock.advance(31 * 60_000);
    await h.services.intents.expireDue();
    const late = await h.webhook({
      type: 'payment.captured',
      providerOrderRef: lapsed.intent.providerOrderRef,
      providerPaymentRef: 'pay_late_statement',
      amountPaise: '700',
    });
    expect(late.outcome).toBe('processed');
    h.clock.advance(60_000);
    const refunded = await refundHold(h, 'svc-commerce', older.hold.id, 400n);
    expect(refunded.response.status, JSON.stringify(refunded.error)).toBe(201);

    const read = (token: string, customerRef = CUSTOMER) =>
      h.client(token).GET('/v1/customers/{customerRef}/statement', {
        params: { path: { customerRef } },
      });
    const statement = await read('svc-core-api');
    expect(statement.response.status, JSON.stringify(statement.error)).toBe(200);
    // The holds money reached, newest first; then the void hold an excess payment's refund returns.
    expect(statement.data?.holds.map((x) => [x.id, x.status])).toEqual([
      [newer.hold.id, 'held'],
      [older.hold.id, 'held'],
      [lapsed.hold.id, 'void'],
    ]);
    expect(statement.data?.refunds.map((r) => [r.kind, r.holdId])).toEqual([
      ['hold', older.hold.id],
      ['excess_payment', lapsed.hold.id],
    ]);
    expect(statement.data?.truncated).toBe(false);
    // The summary's totals: what is held now and what is on its way back.
    const summary = await h.client('customer').GET('/v1/customers/{customerRef}/summary', {
      params: { path: { customerRef: CUSTOMER } },
    });
    expect(statement.data).toMatchObject({
      heldPaise: summary.data!.heldPaise,
      refundingPaise: summary.data!.refundingPaise,
    });

    // core-api's read only: never a customer's, even their own; never a service without it.
    expect((await read('customer')).response.status).toBe(403);
    expect((await read('other-customer')).response.status).toBe(403);
    expect((await read('svc-projects')).response.status).toBe(403);
    // Another customer's statement is empty.
    const theirs = await read('svc-core-api', OTHER_CUSTOMER);
    expect(theirs.data).toMatchObject({ holds: [], refunds: [], heldPaise: '0', truncated: false });
  });

  it('lets staff and services read with the right permission only', async () => {
    const { hold } = await fundedHold(h, 1_000n);
    const support = await h.client('support').GET('/v1/holds', {
      params: { query: { customerRef: CUSTOMER, status: 'held' } },
    });
    expect(support.data?.holds.map((x) => x.id)).toEqual([hold.id]);
    // A service without payments:hold:read (Projects has it, for milestone refunds).
    const network = await h.client('svc-vendor-network').GET('/v1/holds/{holdId}', {
      params: { path: { holdId: hold.id } },
    });
    expect(network.response.status).toBe(403);
    const missing = await h.client('support').GET('/v1/holds/{holdId}', {
      params: { path: { holdId: 'hold_missing' } },
    });
    expect(missing.response.status).toBe(404);
  });
});
