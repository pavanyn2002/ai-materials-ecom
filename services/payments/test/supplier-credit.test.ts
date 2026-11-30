// An order on the supplier's own credit (docs/design/supplier-credit.md D1, SC1; TD-17):
// its hold is held once its intent is settled, in the supplier's custody, and holds no money. It
// posts nothing, collects nothing and pays nothing out, yet it is invoiced, disputed, refunded and
// released as any order's hold; every other custody behaves as before.
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  holds,
  journalEntries,
  outboxEvents,
  paymentIntents,
  payouts,
  refunds,
  releaseBreakdowns,
} from '../src/db/schema';
import { trialBalance } from '../src/ledger/journal';
import { activePayee, fundedHold, refundHold, releaseHold, VENDOR, WORKED } from './fixtures';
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

const commerce = () => h.client('svc-commerce');
const SHARES = [
  { purposeRef: 'mto_credit_1', amountPaise: '600000' },
  { purposeRef: 'mto_credit_2', amountPaise: '400000' },
];

const open = (body: Record<string, unknown> = {}, key: string = randomUUID()) =>
  commerce().POST('/v1/payment-intents', {
    params: { header: { 'idempotency-key': key } },
    body: {
      customerRef: CUSTOMER,
      purpose: 'order',
      purposeRef: 'chk_credit',
      amountPaise: '1000000',
      method: 'supplier_credit',
      shares: SHARES,
      ...body,
    } as never,
  });

const settle = (intentId: string, token = 'svc-commerce') =>
  h.client(token).POST('/v1/payment-intents/{intentId}/supplier-credit/settle', {
    params: { path: { intentId: intentId as `pi_${string}` } },
  });

/** An intent on credit, opened and settled; its two holds are held. */
async function onCredit() {
  const opened = await open();
  expect(opened.response.status, JSON.stringify(opened.error)).toBe(201);
  const settled = await settle(opened.data!.intent.id);
  expect(settled.response.status, JSON.stringify(settled.error)).toBe(200);
  return { intent: opened.data!.intent, holds: settled.data!.holds };
}

const entries = () => h.service.db.select().from(journalEntries);
const holdRow = async (id: string) =>
  (await h.service.db.select().from(holds).where(eq(holds.id, id)))[0]!;
const eventsOf = async (type: string) =>
  (await h.service.db.select().from(outboxEvents).where(eq(outboxEvents.type, type))).map(
    (e) => (e.envelope as { data: Record<string, string> }).data,
  );

describe('opening an intent on credit', () => {
  it('opens a hold per share in the supplier’s custody and asks the aggregator for nothing', async () => {
    const opened = await open();
    expect(opened.response.status, JSON.stringify(opened.error)).toBe(201);
    expect(opened.data?.intent).toMatchObject({
      status: 'created',
      methodRequested: 'supplier_credit',
      amount: { amountPaise: '1000000' },
    });
    expect(opened.data?.holds).toHaveLength(2);
    for (const hold of opened.data!.holds) {
      expect(hold).toMatchObject({ status: 'requested', custody: 'supplier_credit' });
    }
    expect(h.provider.orders.size).toBe(0);
    expect(await entries()).toHaveLength(0);
  });

  it('replays by its key and refuses what the supplier’s credit cannot carry', async () => {
    const key = randomUUID();
    const first = await open({}, key);
    const again = await open({}, key);
    expect(again.data?.intent.id).toBe(first.data?.intent.id);

    const refuse = async (body: Record<string, unknown>) => {
      const res = await open({ purposeRef: `chk_${randomUUID().slice(0, 8)}`, ...body });
      expect(res.response.status, JSON.stringify(body)).toBe(422);
      expect(res.error?.error.code).toBe('SUPPLIER_CREDIT_INVALID');
    };
    await refuse({ shares: undefined });
    await refuse({ emi: { tenureMonths: 6 } });
    await refuse({ purpose: 'milestone' });
    await refuse({ shares: [{ ...SHARES[0], contributionPaise: '1000' }, SHARES[1]] });
    await refuse({ shares: [{ ...SHARES[0], purpose: 'quick_job' }, SHARES[1]] });
  });

  it('is settled only by a service, and only an intent on credit', async () => {
    const opened = await open();
    expect((await settle(opened.data!.intent.id, 'customer')).response.status).toBe(403);
    const plain = await commerce().POST('/v1/payment-intents', {
      params: { header: { 'idempotency-key': randomUUID() } },
      body: {
        customerRef: CUSTOMER,
        purpose: 'order',
        purposeRef: 'ord_plain',
        amountPaise: '1000',
      },
    });
    const refused = await settle(plain.data!.intent.id);
    expect(refused.response.status).toBe(422);
    expect(refused.error?.error.code).toBe('SUPPLIER_CREDIT_INVALID');
  });
});

describe('settling it (SC1)', () => {
  it('holds every share at once and posts, collects and pays nothing', async () => {
    const { intent, holds: settled } = await onCredit();
    for (const hold of settled) {
      expect(hold).toMatchObject({ status: 'held', custody: 'supplier_credit' });
      expect((await holdRow(hold.id)).heldAt).not.toBeNull();
    }
    const row = (
      await h.service.db.select().from(paymentIntents).where(eq(paymentIntents.id, intent.id))
    )[0]!;
    expect(row).toMatchObject({ status: 'captured', capturedPaise: 1_000_000n });
    expect(await entries()).toHaveLength(0);
    expect(await h.service.db.select().from(payouts)).toHaveLength(0);
    // Its owners hear of each hold as of any, and of no payment received.
    expect((await eventsOf('payments.hold.held.v1')).map((e) => e.purposeRef).sort()).toEqual([
      'mto_credit_1',
      'mto_credit_2',
    ]);
    expect(await eventsOf('payments.payment.captured.v1')).toEqual([]);
  });

  it('answers again as it stands, and refuses an intent that has expired', async () => {
    const { intent, holds: first } = await onCredit();
    const again = await settle(intent.id);
    expect(again.response.status).toBe(200);
    expect(again.data?.holds.map((x) => x.id)).toEqual(first.map((x) => x.id));
    expect(await eventsOf('payments.hold.held.v1')).toHaveLength(2);

    const late = await open({ purposeRef: 'chk_late' });
    h.clock.advance(25 * 60 * 60_000);
    await h.services.intents.expireDue();
    const refused = await settle(late.data!.intent.id);
    expect(refused.response.status).toBe(409);
    expect(refused.error?.error.code).toBe('INTENT_EXPIRED');
  });

  it('leaves the customer’s held money as it was', async () => {
    await onCredit();
    const summary = await h.client('customer').GET('/v1/customers/{customerRef}/summary', {
      params: { path: { customerRef: CUSTOMER } },
    });
    expect(summary.data).toMatchObject({ heldPaise: '0', holds: [] });
  });
});

describe('a refund of it', () => {
  it('completes at once with no aggregator call and posts nothing, telling its owner once', async () => {
    const { holds: settled } = await onCredit();
    const refunded = await refundHold(h, 'svc-commerce', settled[0]!.id, 600_000n);
    expect(refunded.response.status, JSON.stringify(refunded.error)).toBe(201);
    expect(refunded.data?.status).toBe('completed');
    expect(await entries()).toHaveLength(0);
    expect(await holdRow(settled[0]!.id)).toMatchObject({
      status: 'refunded',
      refundedPaise: 600_000n,
    });
    expect(await h.service.db.select().from(refunds)).toHaveLength(1);
    expect(await eventsOf('payments.hold.refunded.v1')).toEqual([
      expect.objectContaining({ holdId: settled[0]!.id, holdStatus: 'refunded' }),
    ]);
    // The other share is untouched.
    expect((await holdRow(settled[1]!.id)).status).toBe('held');
  });

  it('keeps the hold held for a part refund, and the same key again changes nothing', async () => {
    const { holds: settled } = await onCredit();
    const key = randomUUID();
    const part = await refundHold(h, 'svc-commerce', settled[0]!.id, 100_000n, key);
    expect(part.data?.status).toBe('completed');
    const again = await refundHold(h, 'svc-commerce', settled[0]!.id, 100_000n, key);
    expect(again.data?.id).toBe(part.data?.id);
    expect(await holdRow(settled[0]!.id)).toMatchObject({
      status: 'held',
      refundedPaise: 100_000n,
    });
    expect(await entries()).toHaveLength(0);
    const tooMuch = await refundHold(h, 'svc-commerce', settled[0]!.id, 600_000n);
    expect(tooMuch.response.status).toBe(422);
  });

  it('refuses a platform-funded refund: nothing was paid into it', async () => {
    const { holds: settled } = await onCredit();
    const res = await commerce().POST('/v1/holds/{holdId}/platform-refund', {
      params: { path: { holdId: settled[0]!.id }, header: { 'idempotency-key': randomUUID() } },
      body: { amountPaise: '1000', reason: 'sample fee' },
    });
    expect(res.response.status).toBe(409);
    expect(res.error?.error.code).toBe('CUSTODY_UNSUPPORTED');
  });
});

describe('its dispute and release', () => {
  it('is frozen by a dispute and released without a posting or a payout', async () => {
    const { holds: settled } = await onCredit();
    const holdId = settled[0]!.id;
    const disputed = await commerce().POST('/v1/holds/{holdId}/dispute', {
      params: { path: { holdId } },
      body: { disputeRef: 'rcv_1' },
    });
    expect(disputed.response.status, JSON.stringify(disputed.error)).toBe(200);
    const frozen = await releaseHold(h, 'svc-projects', holdId, WORKED);
    expect(frozen.response.status).toBe(409);
    expect(frozen.error?.error.code).toBe('HOLD_DISPUTED');
    await commerce().DELETE('/v1/holds/{holdId}/dispute', {
      params: { path: { holdId } },
      body: { disputeRef: 'rcv_1' },
    });

    const released = await releaseHold(h, 'svc-projects', holdId, WORKED);
    expect(released.response.status, JSON.stringify(released.error)).toBe(200);
    expect(released.data?.payouts).toEqual([]);
    expect(released.data?.hold.status).toBe('released');
    expect(await entries()).toHaveLength(0);
    expect(await h.service.db.select().from(payouts)).toHaveLength(0);
    expect(await eventsOf('payments.hold.released.v1')).toEqual([
      expect.objectContaining({ holdId, payoutIds: [] }),
    ]);

    // Kept as sent; the same breakdown again replays and another is refused.
    const [kept] = await h.service.db
      .select()
      .from(releaseBreakdowns)
      .where(eq(releaseBreakdowns.holdId, holdId));
    expect(kept).toMatchObject({ payeeRef: VENDOR, entryId: 'supplier_credit' });
    expect((await releaseHold(h, 'svc-projects', holdId, WORKED)).response.status).toBe(200);
    const other = await releaseHold(h, 'svc-projects', holdId, { ...WORKED, commissionPaise: '1' });
    expect(other.response.status).toBe(409);
    expect(await entries()).toHaveLength(0);
  });
});

describe('every other custody as before', () => {
  it('still posts, holds and pays out an order paid at the aggregator', async () => {
    await activePayee(h);
    const { hold } = await fundedHold(h, 11_800_000n);
    expect(hold.custody).toBe('pa');
    expect((await entries()).length).toBeGreaterThan(0);
    const released = await releaseHold(h, 'svc-projects', hold.id, WORKED);
    expect(released.data?.payouts).toHaveLength(1);
  });
});
