// A business's site stock (docs/design/site-inventory.md; plan TD-26): a site order received
// in parts, corrected and inspected, feeding the site once and never with held goods; issue, use,
// unused return and waste against an issue, never beyond it; counts and reversals once; keys
// replayed and refused; a return taking goods out of the store and a withdrawal putting them back;
// a correction or a return refused once the goods were issued; a staged transfer with a shortfall,
// and one cancelled; usable surplus; custodians by owners and the business's scope; corrections by
// owners only; erasure of a custodian's assignments; another business refused throughout.
import { randomUUID } from 'node:crypto';
import { newId } from '@platform/kernel';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { commercePersonalData } from '../src/modules/commerce';
import {
  budgetFixtures,
  FIRM_SITE,
  MEMBER_ID,
  OWNER_ID,
  PARTNER_ID,
  PURCHASER_ID,
  RECEIVER_ID,
  type Client,
} from './budget-fixtures';
import { SELLER } from './commerce-fixtures';
import { ORG_T, PRINCIPALS, startHarness, type Harness } from './harness';

let h: Harness;
const f = budgetFixtures(() => h);
const m = f.m;

beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.reset();
  m.reset();
});

const CUSTODIAN_ID = (PRINCIPALS['trade-custodian'] as { userId: string }).userId;
const owner = () => h.client('trade-owner');
const custodian = () => h.client('trade-custodian');
const member = () => h.client('trade-member');
const receiver = () => h.client('trade-receiver');
const purchaser = () => h.client('trade-purchaser');
const stranger = () => h.client('org-owner');
const seller = () => h.client('seller-owner');

type Res<T = unknown> = { response: Response; error?: unknown; data?: T };
const code = (res: { error?: unknown }) =>
  (res.error as { error?: { code?: string } } | undefined)?.error?.code;
const ok = <T>(res: Res<T>, status = 200): T => {
  expect(res.response.status, JSON.stringify(res.error)).toBe(status);
  return res.data as T;
};

/** Any route by its template, path parameters, body, key and query. */
function call<T = unknown>(
  who: Client,
  method: 'GET' | 'POST' | 'PUT',
  path: string,
  pathParams: Record<string, string>,
  body?: unknown,
  key?: string | null,
  query?: Record<string, string>,
): Promise<Res<T>> {
  const header = key === null ? undefined : { 'idempotency-key': key ?? randomUUID() };
  return (who[method] as (p: string, o: unknown) => Promise<Res<T>>).call(who, path, {
    params: {
      path: pathParams,
      ...(header && method !== 'GET' ? { header } : {}),
      ...(query ? { query } : {}),
    },
    ...(body !== undefined ? { body } : {}),
  });
}

interface Balance {
  id: string;
  variantId: string;
  lot: string;
  available: number;
  issued: number;
  inTransit: number;
  consumed: number;
  wasted: number;
  returned: number;
  lost: number;
  received: number;
  adjusted: number;
  transferredIn: number;
  transferredOut: number;
}
interface SiteView {
  balances: Balance[];
  held: { variantId: string; quantity: number }[];
  issues: { id: string; outstanding: number; crew: string }[];
  transfers: { id: string; status: string }[];
  custodians: string[];
  mayKeep: boolean;
  mayCorrect: boolean;
}
interface Movement {
  id: string;
  kind: string;
  quantity: number;
  issueId: string | null;
}

const at = (contextId: string) => ({ orgId: ORG_T, contextId });
const view = async (contextId: string, who: Client = member()) =>
  ok(await call<SiteView>(who, 'GET', '/v1/orgs/{orgId}/site-stock/{contextId}', at(contextId)));
const only = async (contextId: string) => {
  const v = await view(contextId);
  expect(v.balances).toHaveLength(1);
  return v.balances[0]!;
};
const keep = (
  contextId: string,
  body: Record<string, unknown>,
  who: Client = custodian(),
  key?: string | null,
) =>
  call<{ movement: Movement | null }>(
    who,
    'POST',
    '/v1/orgs/{orgId}/site-stock/{contextId}/movements',
    at(contextId),
    { occurredAt: h.clock.now().toISOString(), ...body },
    key,
  );
const kept = async (contextId: string, body: Record<string, unknown>, who?: Client) =>
  ok(await keep(contextId, body, who)).movement!;
const reverse = (contextId: string, movementId: string, who: Client = custodian()) =>
  call<{ movement: Movement }>(
    who,
    'POST',
    '/v1/orgs/{orgId}/site-stock/{contextId}/movements/{movementId}/reversal',
    { ...at(contextId), movementId },
    { reason: 'Recorded against the wrong line.' },
  );

/** The firm with its team (a custodian too) and one site, buying `quantity` boxes for it. */
async function siteOrder(quantity: number) {
  const { site, tiles } = await f.firmWithSite();
  h.team.set(ORG_T, [
    { userId: OWNER_ID, role: 'owner' },
    { userId: PARTNER_ID, role: 'owner' },
    { userId: PURCHASER_ID, role: 'purchaser' },
    { userId: MEMBER_ID, role: 'member' },
    { userId: RECEIVER_ID, role: 'receiver' },
    { userId: CUSTODIAN_ID, role: 'custodian' },
  ]);
  await f.buyForFirm(owner());
  await f.addLine(owner(), tiles, quantity);
  const placed = await f.checkOut(owner(), site.id);
  expect(placed.response.status, JSON.stringify(placed.error)).toBe(201);
  await m.pay(placed.data!.checkout);
  const checkoutId = placed.data!.checkout.id;
  const orderId = placed.data!.checkout.orders[0]!.id;
  ok(
    await seller().POST('/v1/orgs/{orgId}/seller-orders/{id}/accept', {
      params: { path: { orgId: SELLER, id: orderId } },
      body: { promisedDate: '2026-10-20' },
    }),
  );
  const sold = { orgId: SELLER, id: orderId };
  const send = async (n: number, batch?: string) =>
    ok(
      await call<{ parts: { id: string }[] }>(
        seller(),
        'POST',
        '/v1/orgs/{orgId}/seller-orders/{id}/parts',
        sold,
        {
          lines: [{ lineNo: 1, quantity: n, ...(batch ? { batch } : {}) }],
          vehicleNumber: 'KA01AB1234',
        },
      ),
    ).parts.at(-1)!.id;
  const delivered = async (dispatchId: string) =>
    ok(
      await call(
        seller(),
        'POST',
        '/v1/orgs/{orgId}/seller-orders/{id}/parts/{dispatchId}/delivered',
        { ...sold, dispatchId },
        { proofPhotoIds: [await m.proof()], receivedBy: 'Ravi, site store' },
        null,
      ),
    );
  const firm = { orgId: ORG_T, orderId };
  type Receiving = { receipts: { id: string; version: number; current: boolean }[] };
  const receipt = (dispatchId: string, lines: Record<string, unknown>[], extra = {}) => ({
    dispatchId,
    receivedAt: h.clock.now().toISOString(),
    lines: lines.map((l) => ({ lineNo: 1, damaged: 0, rejected: 0, held: 0, ...l })),
    photoIds: [],
    ...extra,
  });
  const receive = (dispatchId: string, lines: Record<string, unknown>[], key?: string) =>
    call<Receiving>(
      receiver(),
      'POST',
      '/v1/orgs/{orgId}/receiving/{orderId}/receipts',
      firm,
      receipt(dispatchId, lines),
      key,
    );
  const correct = (receiptId: string, dispatchId: string, lines: Record<string, unknown>[]) =>
    call<Receiving>(
      receiver(),
      'POST',
      '/v1/orgs/{orgId}/receiving/{orderId}/receipts/{receiptId}/corrections',
      { ...firm, receiptId },
      receipt(dispatchId, lines, { reason: 'Recounted at the store.' }),
    );
  const inspect = (receiptId: string, decision: 'accept' | 'reject', quantity: number) =>
    call<Receiving>(
      owner(),
      'POST',
      '/v1/orgs/{orgId}/receiving/{orderId}/receipts/{receiptId}/inspections',
      { ...firm, receiptId },
      { lineNo: 1, decision, quantity, note: 'Shade checked against the sample.' },
    );
  /** All `quantity` sent in one part, delivered and accepted whole (batch B1). */
  const received = async () => {
    const part = await send(quantity, 'B1');
    await delivered(part);
    ok(await receive(part, [{ counted: quantity, accepted: quantity, batch: 'B1' }]));
    return part;
  };
  return { site, tiles, checkoutId, orderId, send, delivered, receive, correct, inspect, received };
}

/** A second open site of the firm. */
async function secondSite(name = 'Villa F') {
  return ok(
    await call<{ id: string }>(
      purchaser(),
      'POST',
      '/v1/orgs/{orgId}/procurement-contexts',
      { orgId: ORG_T },
      { name, siteAddressId: FIRM_SITE },
      null,
    ),
    201,
  );
}

describe('fed by receipts, once (S3)', () => {
  it('takes what the site accepted per lot, never held goods, and an inspection’s release', async () => {
    const o = await siteOrder(100);
    const first = await o.send(60, 'B1');
    const key = randomUUID();
    const got = ok(
      await o.receive(first, [{ counted: 60, accepted: 50, held: 10, batch: 'B1' }], key),
    );
    // The same receipt sent again feeds nothing more.
    ok(await o.receive(first, [{ counted: 60, accepted: 50, held: 10, batch: 'B1' }], key));
    let v = await view(o.site.id);
    expect(v.balances).toHaveLength(1);
    expect(v.balances[0]).toMatchObject({ lot: 'B1', available: 50, received: 50 });
    expect(v.held).toEqual([{ variantId: o.tiles, unit: expect.any(String), quantity: 10 }]);
    // The inspector releases 6 and rejects 4: only the 6 enter.
    ok(await o.inspect(got.receipts[0]!.id, 'accept', 6));
    ok(await o.inspect(got.receipts[0]!.id, 'reject', 4));
    v = await view(o.site.id);
    expect(v.balances[0]).toMatchObject({ available: 56, received: 56 });
    expect(v.held).toEqual([]);
    // A second part in another batch, then corrected down: the difference only, in its lot.
    const second = await o.send(40, 'B2');
    const two = ok(await o.receive(second, [{ counted: 40, accepted: 40, batch: 'B2' }]));
    const twoId = two.receipts.find(
      (r) => r.current && r.version === 1 && r.id !== got.receipts[0]!.id,
    )!.id;
    ok(await o.correct(twoId, second, [{ counted: 40, accepted: 38, damaged: 2, batch: 'B2' }]));
    v = await view(o.site.id);
    const byLot = Object.fromEntries(v.balances.map((b) => [b.lot, b.available]));
    expect(byLot).toEqual({ B1: 56, B2: 38 });
    const moves = ok(
      await call<{ movements: Movement[] }>(
        member(),
        'GET',
        '/v1/orgs/{orgId}/site-stock/{contextId}/movements',
        at(o.site.id),
      ),
    ).movements;
    expect(moves.map((x) => x.kind).sort()).toEqual([
      'receipt',
      'receipt',
      'receipt',
      'receipt_correction',
    ]);
  });

  it('refuses a correction that would take back goods already issued', async () => {
    const o = await siteOrder(60);
    const part = await o.send(60, 'B1');
    const got = ok(await o.receive(part, [{ counted: 60, accepted: 60, batch: 'B1' }]));
    const line = await only(o.site.id);
    await kept(o.site.id, { kind: 'issue', balanceId: line.id, quantity: 55, crew: 'Tiling gang' });
    const refused = await o.correct(got.receipts[0]!.id, part, [
      { counted: 60, accepted: 50, damaged: 10, batch: 'B1' },
    ]);
    expect(refused.response.status).toBe(409);
    expect(code(refused)).toBe('SITE_STOCK_IN_USE');
    expect(await only(o.site.id)).toMatchObject({ available: 5, issued: 55, received: 60 });
  });
});

describe('issue is not consumption (S5, S6)', () => {
  it('records use, an unused return and waste against an issue, never beyond it', async () => {
    const o = await siteOrder(100);
    await o.received();
    const line = await only(o.site.id);
    const issue = await kept(o.site.id, {
      kind: 'issue',
      balanceId: line.id,
      quantity: 40,
      crew: 'Masonry gang',
      workPackage: 'Ground floor walls',
    });
    expect((await view(o.site.id)).issues).toEqual([
      expect.objectContaining({ id: issue.id, outstanding: 40, crew: 'Masonry gang' }),
    ]);
    await kept(o.site.id, {
      kind: 'consumption',
      balanceId: line.id,
      quantity: 32,
      issueId: issue.id,
    });
    await kept(o.site.id, {
      kind: 'crew_return',
      balanceId: line.id,
      quantity: 6,
      issueId: issue.id,
    });
    await kept(o.site.id, {
      kind: 'waste',
      balanceId: line.id,
      quantity: 2,
      issueId: issue.id,
      reason: 'breakage',
    });
    const over = await keep(o.site.id, {
      kind: 'consumption',
      balanceId: line.id,
      quantity: 1,
      issueId: issue.id,
    });
    expect(code(over)).toBe('ISSUE_SHORT');
    expect(await only(o.site.id)).toMatchObject({
      available: 66,
      issued: 0,
      consumed: 32,
      wasted: 2,
      received: 100,
    });
    expect((await view(o.site.id)).issues).toEqual([]);
    // Use straight from the store needs the business's leave (off by default).
    expect(
      code(await keep(o.site.id, { kind: 'consumption', balanceId: line.id, quantity: 1 })),
    ).toBe('ISSUE_REQUIRED');
    await f.setting('commerce.site_stock.direct_consumption', true);
    await kept(o.site.id, { kind: 'consumption', balanceId: line.id, quantity: 1 });
    // Waste needs its reason; the store never gives more than it has.
    expect(code(await keep(o.site.id, { kind: 'waste', balanceId: line.id, quantity: 1 }))).toBe(
      'STOCK_MOVE_INVALID',
    );
    const much = await keep(o.site.id, {
      kind: 'issue',
      balanceId: line.id,
      quantity: 66,
      crew: 'Gang B',
    });
    expect(code(much)).toBe('SITE_STOCK_IN_USE');
    expect((await only(o.site.id)).available).toBe(65);
  });

  it('lets only those who keep stock keep it, and hides it from another business', async () => {
    const o = await siteOrder(10);
    await o.received();
    const line = await only(o.site.id);
    const body = { kind: 'issue', balanceId: line.id, quantity: 1, crew: 'Gang A' };
    for (const who of [member(), receiver(), purchaser()]) {
      expect((await keep(o.site.id, body, who)).response.status).toBe(403);
    }
    expect((await keep(o.site.id, body, owner())).response.status).toBe(200);
    expect(
      (await call(stranger(), 'GET', '/v1/orgs/{orgId}/site-stock/{contextId}', at(o.site.id)))
        .response.status,
    ).toBe(403);
    const missing = await call(
      member(),
      'GET',
      '/v1/orgs/{orgId}/site-stock/{contextId}',
      at(newId('pcx')),
    );
    expect(missing.response.status).toBe(404);
    // A line of this site named under another site is absent.
    const other = await secondSite();
    expect((await keep(other.id, body)).response.status).toBe(404);
  });
});

describe('keys, counts and reversals (S7 to S9)', () => {
  it('answers a key once, refuses it with another body, and needs one', async () => {
    const o = await siteOrder(20);
    await o.received();
    const line = await only(o.site.id);
    const key = randomUUID();
    const body = { kind: 'issue', balanceId: line.id, quantity: 5, crew: 'Gang A' };
    const first = ok(await keep(o.site.id, body, custodian(), key)).movement!;
    const again = ok(await keep(o.site.id, body, custodian(), key)).movement!;
    expect(again.id).toBe(first.id);
    expect((await only(o.site.id)).available).toBe(15);
    expect(code(await keep(o.site.id, { ...body, quantity: 6 }, custodian(), key))).toBe(
      'IDEMPOTENCY_MISMATCH',
    );
    expect(code(await keep(o.site.id, body, custodian(), null))).toBe('IDEMPOTENCY_KEY_REQUIRED');
    // A draft sent later says when it happened: within the days back only.
    const old = new Date(h.clock.now().getTime() - 8 * 86_400_000).toISOString();
    expect(code(await keep(o.site.id, { ...body, occurredAt: old }))).toBe('OCCURRED_AT_INVALID');
  });

  it('counts the store with a reason and reverses a movement once', async () => {
    const o = await siteOrder(100);
    await o.received();
    const line = await only(o.site.id);
    const loss = await kept(o.site.id, {
      kind: 'count',
      balanceId: line.id,
      counted: 98,
      expected: 100,
      note: 'Saturday count',
    });
    expect(loss).toMatchObject({ kind: 'count_loss', quantity: 2 });
    expect(await only(o.site.id)).toMatchObject({ available: 98, adjusted: -2 });
    const match = await kept(o.site.id, {
      kind: 'count',
      balanceId: line.id,
      counted: 98,
      expected: 98,
      note: 'Monday count',
    });
    expect(match).toMatchObject({ kind: 'count_match', quantity: 0 });
    ok(await reverse(o.site.id, loss.id));
    expect(await only(o.site.id)).toMatchObject({ available: 100, adjusted: 0 });
    expect(code(await reverse(o.site.id, loss.id))).toBe('REVERSED');
    const fed = ok(
      await call<{ movements: Movement[] }>(
        member(),
        'GET',
        '/v1/orgs/{orgId}/site-stock/{contextId}/movements',
        at(o.site.id),
      ),
    ).movements.find((x) => x.kind === 'receipt')!;
    expect(code(await reverse(o.site.id, fed.id))).toBe('NOT_REVERSIBLE');
    const issue = await kept(o.site.id, {
      kind: 'issue',
      balanceId: line.id,
      quantity: 10,
      crew: 'Gang A',
    });
    await kept(o.site.id, {
      kind: 'consumption',
      balanceId: line.id,
      quantity: 3,
      issueId: issue.id,
    });
    expect(code(await reverse(o.site.id, issue.id))).toBe('ISSUE_IN_USE');
    // Owners only, where the business says so.
    await f.setting('commerce.site_stock.corrections_by', 'owners');
    expect(
      code(
        await keep(o.site.id, {
          kind: 'count',
          balanceId: line.id,
          counted: 1,
          expected: 90,
          note: 'count',
        }),
      ),
    ).toBe('OWNERS_CORRECT');
    expect((await view(o.site.id, custodian())).mayCorrect).toBe(false);
    await kept(
      o.site.id,
      { kind: 'count', balanceId: line.id, counted: 88, expected: 90, note: 'Owner’s count' },
      owner(),
    );
  });

  it('refuses a count drafted before the store changed (review 2)', async () => {
    const o = await siteOrder(50);
    await o.received();
    const line = await only(o.site.id);
    // Drafted offline at 10:00 seeing 50; someone issued 20 since.
    const drafted = new Date(h.clock.now().getTime() - 2 * 3_600_000).toISOString();
    await kept(o.site.id, { kind: 'issue', balanceId: line.id, quantity: 20, crew: 'Gang B' });
    const stale = await keep(o.site.id, {
      kind: 'count',
      balanceId: line.id,
      counted: 50,
      expected: 50,
      note: 'Morning count',
      occurredAt: drafted,
    });
    expect(code(stale)).toBe('COUNT_STALE');
    // Even when the store shows the figure again, a movement recorded after the count refuses it.
    const crew = (await view(o.site.id)).issues[0]!;
    await kept(o.site.id, {
      kind: 'crew_return',
      balanceId: line.id,
      quantity: 20,
      issueId: crew.id,
    });
    expect((await only(o.site.id)).available).toBe(50);
    const again = await keep(o.site.id, {
      kind: 'count',
      balanceId: line.id,
      counted: 48,
      expected: 50,
      note: 'Morning count',
      occurredAt: drafted,
    });
    expect(code(again)).toBe('COUNT_STALE');
    expect(
      code(
        await keep(o.site.id, {
          kind: 'count',
          balanceId: line.id,
          counted: 48,
          expected: 49,
          note: 'Now',
        }),
      ),
    ).toBe('COUNT_STALE');
    expect((await only(o.site.id)).available).toBe(50);
    await kept(o.site.id, {
      kind: 'count',
      balanceId: line.id,
      counted: 48,
      expected: 50,
      note: 'Now',
    });
    expect((await only(o.site.id)).available).toBe(48);
  });

  it('records a draft sent twice at once a single time (review 5d)', async () => {
    const o = await siteOrder(20);
    await o.received();
    const line = await only(o.site.id);
    const key = randomUUID();
    const body = { kind: 'issue', balanceId: line.id, quantity: 5, crew: 'Gang A' };
    const [a, b] = await Promise.all([
      keep(o.site.id, body, custodian(), key),
      keep(o.site.id, body, custodian(), key),
    ]);
    expect(ok(a).movement!.id).toBe(ok(b).movement!.id);
    expect(await only(o.site.id)).toMatchObject({ available: 15, issued: 5 });
  });
});

describe('returns, once (S4)', () => {
  it('takes a return’s units out of the store, refuses what was issued, and puts back a withdrawal', async () => {
    const o = await siteOrder(100);
    const part = await o.send(100, 'B1');
    await o.delivered(part);
    ok(await o.receive(part, [{ counted: 100, accepted: 96, damaged: 4, batch: 'B1' }]));
    const line = await only(o.site.id);
    const issue = await kept(o.site.id, {
      kind: 'issue',
      balanceId: line.id,
      quantity: 90,
      crew: 'Tiling gang',
    });
    const ask = async () =>
      call(
        m.customer(),
        'POST',
        '/v1/checkouts/{id}/orders/{orderId}/return',
        { id: o.checkoutId, orderId: o.orderId },
        {
          reason: 'wrong_item',
          description: 'These boxes are the wrong shade of grey.',
          photoIds: [await m.sitePhoto()],
          lines: [{ lineNo: 1, quantity: 12 }],
          outcome: 'refund',
        },
        null,
      );
    // 4 damaged go first; 8 more are needed from a store holding 6.
    const refused = await ask();
    expect(code(refused)).toBe('SITE_STOCK_IN_USE');
    // Refused before the money is disputed (review 4).
    const { holdId } = await m.order(o.orderId);
    expect(h.milestonePayments.disputeRefs.get(holdId)?.has(o.orderId) ?? false).toBe(false);
    await kept(o.site.id, {
      kind: 'crew_return',
      balanceId: line.id,
      quantity: 10,
      issueId: issue.id,
    });
    ok(await ask());
    expect(await only(o.site.id)).toMatchObject({ available: 8, returned: 8, issued: 80 });
    ok(
      await call(
        m.customer(),
        'POST',
        '/v1/checkouts/{id}/orders/{orderId}/return/withdraw',
        { id: o.checkoutId, orderId: o.orderId },
        undefined,
        null,
      ),
    );
    expect(await only(o.site.id)).toMatchObject({ available: 16, returned: 0 });
  });

  /** A return of some boxes of line 1, asked by the firm's placer on its checkout. */
  async function askReturn(
    o: Awaited<ReturnType<typeof siteOrder>>,
    quantity: number,
    outcome: 'refund' | 'replace' = 'refund',
  ) {
    return call(
      m.customer(),
      'POST',
      '/v1/checkouts/{id}/orders/{orderId}/return',
      { id: o.checkoutId, orderId: o.orderId },
      {
        reason: 'wrong_item',
        description: 'These boxes are the wrong shade of grey.',
        photoIds: [await m.sitePhoto()],
        lines: [{ lineNo: 1, quantity }],
        outcome,
      },
      null,
    );
  }

  it('fixes what a return takes when it is asked: a later inspection moves only what it releases (review 1)', async () => {
    const o = await siteOrder(10);
    const part = await o.send(10, 'B1');
    await o.delivered(part);
    const got = ok(await o.receive(part, [{ counted: 10, accepted: 6, held: 4, batch: 'B1' }]));
    expect((await only(o.site.id)).available).toBe(6);
    // Held goods cannot be returned yet: the 4 returned come from the store.
    ok(await askReturn(o, 4));
    expect(await only(o.site.id)).toMatchObject({ available: 2, returned: 4 });
    // The inspector rejects 2 and releases 2: only the 2 released enter; nothing comes back.
    ok(await o.inspect(got.receipts[0]!.id, 'reject', 2));
    expect(await only(o.site.id)).toMatchObject({ available: 2, returned: 4 });
    ok(await o.inspect(got.receipts[0]!.id, 'accept', 2));
    expect(await only(o.site.id)).toMatchObject({ available: 4, returned: 4, received: 8 });
  });

  it('brings a replacement into the store once it arrives (review 5d)', async () => {
    const o = await siteOrder(10);
    await o.received();
    ok(await askReturn(o, 2, 'replace'));
    expect(await only(o.site.id)).toMatchObject({ available: 8, returned: 2 });
    const sold = { params: { path: { orgId: SELLER, id: o.orderId } } };
    ok(await seller().POST('/v1/orgs/{orgId}/seller-orders/{id}/return/received', sold));
    ok(
      await seller().POST('/v1/orgs/{orgId}/seller-orders/{id}/return/replaced', {
        ...sold,
        body: { proofPhotoIds: [await m.proof()], receivedBy: 'Ravi, site store' },
      }),
    );
    const v = await view(o.site.id);
    expect(Object.fromEntries(v.balances.map((b) => [b.lot, b.available]))).toEqual({
      '': 2,
      B1: 8,
    });
    // Read again, nothing more comes in.
    expect((await view(o.site.id)).balances.reduce((n, b) => n + b.available, 0)).toBe(10);
  });
});

describe('transfers within the business (S10)', () => {
  it('sends goods to another site in two steps, a shortfall lost with its reason, one cancelled', async () => {
    const o = await siteOrder(100);
    await o.received();
    const line = await only(o.site.id);
    const villaF = await secondSite();
    const send = (quantity: number) =>
      call<{ id: string; status: string }>(
        custodian(),
        'POST',
        '/v1/orgs/{orgId}/site-stock/{contextId}/transfers',
        at(o.site.id),
        { toContextId: villaF.id, lines: [{ balanceId: line.id, quantity }], note: 'For the slab' },
      );
    const sent = ok(await send(20));
    expect(await only(o.site.id)).toMatchObject({ available: 80, inTransit: 20 });
    expect((await view(villaF.id)).balances).toEqual([]);
    const receive = (id: string, received: number[], note?: string) =>
      call<{ status: string }>(
        custodian(),
        'POST',
        '/v1/orgs/{orgId}/site-stock-transfers/{transferId}/receipt',
        { orgId: ORG_T, transferId: id },
        { received, ...(note ? { note } : {}) },
        null,
      );
    expect(code(await receive(sent.id, [19]))).toBe('TRANSFER_INVALID');
    expect(ok(await receive(sent.id, [19], 'One box broke in the truck')).status).toBe('received');
    // The same answer again is a replay; another is refused.
    ok(await receive(sent.id, [19], 'One box broke in the truck'));
    expect(code(await receive(sent.id, [20]))).toBe('TRANSFER_DONE');
    expect(await only(o.site.id)).toMatchObject({
      available: 80,
      inTransit: 0,
      lost: 1,
      transferredOut: 19,
    });
    expect(await only(villaF.id)).toMatchObject({ lot: 'B1', available: 19, transferredIn: 19 });
    const second = ok(await send(5));
    const cancel = (id: string) =>
      call<{ status: string }>(
        custodian(),
        'POST',
        '/v1/orgs/{orgId}/site-stock-transfers/{transferId}/cancel',
        { orgId: ORG_T, transferId: id },
        undefined,
        null,
      );
    expect(ok(await cancel(second.id)).status).toBe('cancelled');
    expect(await only(o.site.id)).toMatchObject({ available: 80, inTransit: 0 });
    expect(code(await receive(second.id, [5]))).toBe('TRANSFER_DONE');
    // Never to a site that is not the business's own.
    const nowhere = await call(
      custodian(),
      'POST',
      '/v1/orgs/{orgId}/site-stock/{contextId}/transfers',
      at(o.site.id),
      {
        toContextId: newId('pcx'),
        lines: [{ balanceId: line.id, quantity: 1 }],
      },
    );
    expect(nowhere.response.status).toBe(404);
    expect(code(await send(81))).toBe('SITE_STOCK_IN_USE');
  });

  it('shows usable surplus at the business’s other sites, every site or closed ones only', async () => {
    const o = await siteOrder(30);
    await o.received();
    const villaF = await secondSite();
    const surplus = async (exceptContextId: string) =>
      ok(
        await call<{
          surplus: { variantId: string; available: number; sites: { contextId: string }[] }[];
        }>(
          member(),
          'GET',
          '/v1/orgs/{orgId}/site-stock-surplus',
          { orgId: ORG_T },
          undefined,
          null,
          { exceptContextId },
        ),
      ).surplus;
    expect(await surplus(villaF.id)).toEqual([
      expect.objectContaining({
        variantId: o.tiles,
        available: 30,
        sites: [expect.objectContaining({ contextId: o.site.id })],
      }),
    ]);
    expect(await surplus(o.site.id)).toEqual([]);
    await f.setting('commerce.site_stock.surplus_from', 'closed_sites');
    expect(await surplus(villaF.id)).toEqual([]);
  });
});

describe('custodians (S11)', () => {
  it('lets owners name each site’s keepers, and keeps others out where the business says so', async () => {
    const o = await siteOrder(10);
    await o.received();
    const line = await only(o.site.id);
    const name = (userIds: string[], who: Client = owner()) =>
      call<{ custodians: string[] }>(
        who,
        'PUT',
        '/v1/orgs/{orgId}/site-stock/{contextId}/custodians',
        at(o.site.id),
        { userIds },
        null,
      );
    await f.setting('commerce.site_stock.custodian_scope', 'assigned');
    const body = { kind: 'issue', balanceId: line.id, quantity: 1, crew: 'Gang A' };
    expect(code(await keep(o.site.id, body))).toBe('NOT_CUSTODIAN');
    expect((await view(o.site.id, custodian())).mayKeep).toBe(false);
    expect(code(await name([RECEIVER_ID]))).toBe('CUSTODIAN_INVALID');
    expect((await name([CUSTODIAN_ID], custodian())).response.status).toBe(403);
    expect(ok(await name([CUSTODIAN_ID])).custodians).toEqual([CUSTODIAN_ID]);
    ok(await keep(o.site.id, body));
    expect((await view(o.site.id)).custodians).toEqual([CUSTODIAN_ID]);
    // Erasing the custodian ends their assignments; the stock's records stay.
    const erased = await commercePersonalData({ db: h.service.db, clock: h.clock }).erase(
      CUSTODIAN_ID,
      {
        requestId: 'dsr_01M4T0000000000000000TEST01',
        at: h.clock.now(),
      },
    );
    expect(erased.deleted['site custodian assignments']).toBe(1);
    expect((await view(o.site.id)).custodians).toEqual([]);
    expect((await only(o.site.id)).issued).toBe(1);
  });
});
