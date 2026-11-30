// A supplier's own delivery (docs/design/own-delivery.md, FG-14): the buyer's delivery code for the
// whole order or each part, read by the buyer alone, entered at the handover as the buyer's policy
// asks (a wrong one counted before the refusal, five lock it, a new one asked), the handover then
// proved by the code; and each part's delivery challan, numbered per seller and financial year,
// the same number when printed again. Never a code in an audit row; other buyers and sellers
// refused.
import { randomUUID } from 'node:crypto';
import { newId } from '@platform/kernel';
import { eq, like } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  auditLog,
  commerceDeliveryChallans,
  commerceHandovers,
  commerceSiteFacts,
  configValues,
} from './schema';
import { SELLER } from './commerce-fixtures';
import { startHarness, type Harness } from './harness';
import { marketplaceFixtures, SELLER_TWO } from './marketplace-fixtures';

let h: Harness;
const m = marketplaceFixtures(() => h);

beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.reset();
  m.reset();
  await h.service.db.delete(commerceSiteFacts);
});

type Client = ReturnType<Harness['client']>;
type Res<T = Record<string, unknown>> = { response: Response; error?: unknown; data?: T };
const buyer = () => m.customer();
const outsider = () => h.client('outsider');
const seller = () => h.client('seller-owner');
const sellerTwo = () => h.client('seller-two-owner');
const db = () => h.service.db;
const code = (res: { error?: unknown }) =>
  (res.error as { error?: { code?: string } } | undefined)?.error?.code;
const details = (res: { error?: unknown }) =>
  (res.error as { error?: { details?: Record<string, unknown> } } | undefined)?.error?.details;

const call = <T = Record<string, unknown>>(
  who: Client,
  method: 'GET' | 'POST',
  path: string,
  pathParams: Record<string, string>,
  body?: unknown,
  header?: Record<string, string>,
) =>
  (who[method] as (p: string, o: unknown) => Promise<Res<T>>).call(who, path, {
    params: { path: pathParams, ...(header ? { header } : {}) },
    ...(body !== undefined ? { body } : {}),
  });

const sold = (id: string, orgId: string = SELLER) => ({ orgId, id });
const step = (path: string, id: string, body?: unknown, who: Client = seller()) =>
  call(who, 'POST', `/v1/orgs/{orgId}/seller-orders/{id}/${path}`, sold(id), body);

async function setting(key: string, value: unknown, scope = 'default') {
  h.clock.advance(1_000);
  const from = new Date(h.clock.now().getTime() - 60_000);
  await db()
    .insert(configValues)
    .values({
      id: newId('cfv'),
      key,
      scope,
      value,
      validFrom: from,
      status: 'active',
      approval: 'one',
      createdBy: 'system',
      createdAt: from,
      activatedBy: 'system',
      activatedAt: from,
    });
  await h.deps.settings.reload();
}

/** The seller's own delivery of `quantity` sacks of tiles to the household, accepted. */
async function ownDelivery(quantity: number) {
  const set = await m.market();
  await m.addToCart(set.tiles, quantity);
  const { checkout } = await m.checkOut();
  await m.pay(checkout);
  const id = checkout.orders[0]!.id;
  expect((await m.order(id)).deliveryMode).toBe('seller');
  const accepted = await step('accept', id, { promisedDate: '2026-10-20' });
  expect(accepted.response.status, JSON.stringify(accepted.error)).toBe(200);
  return { checkout, id };
}

type Codes = {
  policy: string;
  codes: { targetId: string; seq: number | null; state: string; code?: string | null }[];
};
const codesOf = (checkoutId: string, orderId: string, who: Client = buyer()) =>
  call<Codes>(who, 'GET', '/v1/checkouts/{id}/orders/{orderId}/delivery-codes', {
    id: checkoutId,
    orderId,
  });
const deliver = async (id: string, deliveryCode?: string) =>
  step('deliver', id, {
    proofPhotoIds: [await m.proof()],
    receivedBy: 'Ravi',
    ...(deliveryCode ? { deliveryCode } : {}),
  });
const wrongOf = (right: string) => String((Number(right) + 1) % 1_000_000).padStart(6, '0');

describe('the whole order’s delivery code (D1–D4)', () => {
  it('is the buyer’s to read and proves the handover; a wrong one is counted first', async () => {
    const { checkout, id } = await ownDelivery(2);
    expect((await step('dispatch', id, {})).response.status).toBe(200);
    const read = await codesOf(checkout.id, id);
    expect(read.data).toMatchObject({
      policy: 'optional',
      codes: [{ targetId: id, seq: null, state: 'active' }],
    });
    const right = read.data!.codes[0]!.code!;
    expect(right).toMatch(/^\d{6}$/);
    // The same code on a second read; nobody else reads it, the seller sees its state only.
    expect((await codesOf(checkout.id, id)).data!.codes[0]!.code).toBe(right);
    expect((await codesOf(checkout.id, id, outsider())).response.status).toBe(404);
    const sellerView = await call(
      seller(),
      'GET',
      '/v1/orgs/{orgId}/seller-orders/{id}/delivery-codes',
      sold(id),
    );
    expect(JSON.stringify(sellerView.data)).not.toContain(right);
    expect(sellerView.data).toMatchObject({ codes: [{ state: 'active', attemptsLeft: 5 }] });
    expect(
      (
        await call(
          sellerTwo(),
          'GET',
          '/v1/orgs/{orgId}/seller-orders/{id}/delivery-codes',
          sold(id, SELLER_TWO),
        )
      ).response.status,
    ).toBe(404);

    const wrong = await deliver(id, wrongOf(right));
    expect(code(wrong)).toBe('DELIVERY_CODE_INVALID');
    expect(details(wrong)).toMatchObject({ attemptsLeft: 4 });
    expect((await m.order(id)).status).toBe('dispatched');
    const ok = await deliver(id, right);
    expect(ok.response.status, JSON.stringify(ok.error)).toBe(200);
    expect((await m.order(id)).status).toBe('delivered');
    const [handover] = await db()
      .select()
      .from(commerceHandovers)
      .where(eq(commerceHandovers.orderId, id));
    expect(handover).toMatchObject({ method: 'code' });
    // Nothing waits for a code any more; no audit row holds one.
    expect((await codesOf(checkout.id, id)).data!.codes).toEqual([]);
    const audits = await db()
      .select()
      .from(auditLog)
      .where(like(auditLog.action, 'commerce.seller_order.delivery_code_%'));
    expect(audits.map((a) => a.action).sort()).toEqual([
      'commerce.seller_order.delivery_code_confirmed',
      'commerce.seller_order.delivery_code_refused',
    ]);
    expect(JSON.stringify(audits)).not.toContain(right);
  });

  it('is asked for when the buying side requires it', async () => {
    await setting('commerce.delivery_code.policy', 'required');
    const { checkout, id } = await ownDelivery(2);
    await step('dispatch', id, {});
    expect(code(await deliver(id))).toBe('DELIVERY_CODE_REQUIRED');
    const right = (await codesOf(checkout.id, id)).data!.codes[0]!.code!;
    expect((await deliver(id, right)).response.status).toBe(200);
  });

  it('is ignored when the buying side has it off', async () => {
    await setting('commerce.delivery_code.policy', 'off');
    const other = await ownDelivery(1);
    await step('dispatch', other.id, {});
    expect((await codesOf(other.checkout.id, other.id)).data).toEqual({ policy: 'off', codes: [] });
    expect((await deliver(other.id, '000000')).response.status).toBe(200);
  });

  it('locks after five wrong entries until the buyer asks a new one', async () => {
    await setting('commerce.delivery_code.policy', 'required');
    const { checkout, id } = await ownDelivery(2);
    await step('dispatch', id, {});
    const first = (await codesOf(checkout.id, id)).data!.codes[0]!.code!;
    for (let i = 0; i < 4; i += 1)
      expect(code(await deliver(id, wrongOf(first)))).toBe('DELIVERY_CODE_INVALID');
    expect(code(await deliver(id, wrongOf(first)))).toBe('DELIVERY_CODE_LOCKED');
    expect(code(await deliver(id, first))).toBe('DELIVERY_CODE_LOCKED');
    expect((await codesOf(checkout.id, id)).data!.codes[0]).toMatchObject({
      state: 'locked',
      code: null,
    });
    const renew = () =>
      call(buyer(), 'POST', '/v1/checkouts/{id}/orders/{orderId}/delivery-codes/{targetId}/renew', {
        id: checkout.id,
        orderId: id,
        targetId: id,
      });
    expect((await renew()).data).toMatchObject({ state: 'active', attemptsLeft: 5, issuesLeft: 3 });
    const second = (await codesOf(checkout.id, id)).data!.codes[0]!.code!;
    // The old code is another issue's: it no longer opens the delivery (unless it happens to match).
    if (second !== first) expect(code(await deliver(id, first))).toBe('DELIVERY_CODE_INVALID');
    expect((await deliver(id, second)).response.status).toBe(200);
    expect(code(await renew())).toBe('NOT_FOUND');
  });
});

describe('parts: a code and a challan each (D1, C1–C4)', () => {
  const sendPart = (id: string, quantity: number) => {
    const who = seller();
    return (
      who.POST as unknown as (
        p: string,
        o: unknown,
      ) => Promise<Res<{ parts: { id: string; seq: number; kind: string }[] }>>
    ).call(who, '/v1/orgs/{orgId}/seller-orders/{id}/parts', {
      params: { path: sold(id), header: { 'idempotency-key': randomUUID() } },
      body: { lines: [{ lineNo: 1, quantity }], vehicleNumber: 'KA01AB1234' },
    });
  };
  const challan = (id: string, dispatchId: string, who: Client = seller(), orgId = SELLER) =>
    call<{ number: string; html: string }>(
      who,
      'POST',
      '/v1/orgs/{orgId}/seller-orders/{id}/parts/{dispatchId}/challan',
      { orgId, id, dispatchId },
    );

  it('gives each part its own code, and one part’s code never opens another', async () => {
    const { checkout, id } = await ownDelivery(4);
    await sendPart(id, 1);
    const sent = await sendPart(id, 1);
    const parts = sent.data!.parts.filter((p) => p.kind === 'shipment');
    expect(parts).toHaveLength(2);
    const codes = (await codesOf(checkout.id, id)).data!.codes;
    expect(codes.map((c) => c.seq)).toEqual([1, 2]);
    const [one, two] = codes;
    const delivered = (dispatchId: string, deliveryCode: string) =>
      m.proof().then((photo) =>
        call(
          seller(),
          'POST',
          '/v1/orgs/{orgId}/seller-orders/{id}/parts/{dispatchId}/delivered',
          { orgId: SELLER, id, dispatchId },
          {
            proofPhotoIds: [photo],
            receivedBy: 'Site engineer',
            deliveryCode,
          },
        ),
      );
    if (one!.code !== two!.code) {
      expect(code(await delivered(two!.targetId, one!.code!))).toBe('DELIVERY_CODE_INVALID');
    }
    const done = await delivered(one!.targetId, one!.code!);
    expect(done.response.status, JSON.stringify(done.error)).toBe(200);
    const [handover] = await db()
      .select()
      .from(commerceHandovers)
      .where(eq(commerceHandovers.dispatchId, one!.targetId));
    expect(handover).toMatchObject({ method: 'code' });
    expect((await codesOf(checkout.id, id)).data!.codes.map((c) => c.seq)).toEqual([2]);
  });

  it('numbers each part’s challan in turn, the same number again, with r.55’s fields', async () => {
    const { id } = await ownDelivery(4);
    const a = (await sendPart(id, 1)).data!.parts.at(-1)!;
    const b = (await sendPart(id, 2)).data!.parts.at(-1)!;
    const first = await challan(id, a.id);
    expect(first.response.status, JSON.stringify(first.error)).toBe(200);
    expect(first.data!.number).toMatch(/^DC\/\d{4}\/000001$/);
    expect((await challan(id, b.id)).data!.number).toMatch(/\/000002$/);
    expect((await challan(id, a.id)).data!.number).toBe(first.data!.number);
    const html = first.data!.html;
    expect(html).toContain('Delivery challan');
    expect(html).toContain('KA01AB1234');
    expect(html).toContain('Not a tax invoice');
    expect(html).toMatch(/HSN/);
    expect(await db().select().from(commerceDeliveryChallans)).toHaveLength(2);
    // Another seller's order is absent; a seller's prefix is its own.
    expect((await challan(id, a.id, sellerTwo(), SELLER_TWO)).response.status).toBe(404);
    expect((await challan(id, 'odp_01M4T000000000000000000099')).response.status).toBe(404);
    await setting('commerce.challan.prefix', 'TS', `party:${SELLER}`);
    const c = (await sendPart(id, 1)).data!.parts.at(-1)!;
    expect((await challan(id, c.id)).data!.number).toMatch(/^TS\/\d{4}\/000003$/);
  });
});
