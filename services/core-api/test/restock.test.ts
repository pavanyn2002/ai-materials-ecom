// Restock suggestions and draft purchases through the API (docs/design/restock-suggestions.md;
// plan TD-22): off until switched on per supplier (RS6); a suggestion from the offer's real
// sales and returns with every figure (RS1), counting checkouts' holds and transfers on the way;
// the supplier's own settings change the number; nothing suggested without the least history
// (RS3); a draft started once per key keeps each line's figures (RS5), is edited under its
// version, placed (then counted as coming), closed or discarded, and never changes stock (RS2);
// another seller's offers and drafts are absent, and a member reads but cannot write (RS4).
import { randomUUID } from 'node:crypto';
import { auditLog } from '@platform/db-kit';
import { newId } from '@platform/kernel';
import { eq, like, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { coreModules } from '../src/app';
import {
  commercePriceItems,
  commerceRestockDrafts,
  commerceStockMovements,
  configValues,
} from './schema';
import { commerceFixtures, SELLER } from './commerce-fixtures';
import { startHarness, type Harness } from './harness';

let h: Harness;
const f = commerceFixtures(() => h);

beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.reset();
});

const SELLER_TWO = 'org_01M4T00000000000000000SEC2';
const DAY = 24 * 3_600_000;
const commerce = () => coreModules(h.deps).commerce;
const buyer = { type: 'user' as const, id: 'usr_checkout' };
const counter = { type: 'user' as const, id: 'usr_counter' };
const member = () => h.client('seller-member');
const rival = () => h.client('seller-two-owner');

async function setting(key: string, value: unknown, scope = 'default') {
  h.clock.advance(1_000);
  const from = new Date(h.clock.now().getTime() - 60_000);
  await h.service.db.insert(configValues).values({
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
const mine = (key: string, value: unknown, orgId = SELLER) =>
  setting(`commerce.restock.${key}`, value, `party:${orgId}`);
const switchOn = (orgId = SELLER) => mine('enabled', true, orgId);

async function address(code: string) {
  const res = await f.seller().POST('/v1/orgs/{orgId}/locations', {
    params: { path: { orgId: SELLER } },
    body: {
      code,
      name: `${code} store`,
      line1: '22 Hosur Road',
      city: 'Bengaluru',
      stateCode: 'KA',
      pincode: '560068',
    },
  });
  expect(res.response.status, JSON.stringify(res.error)).toBe(201);
  return res.data!.id;
}

async function offerAt(variantId: string, locationId: string, stock: number | null) {
  const res = await f.seller().PUT('/v1/orgs/{orgId}/offers', {
    params: { path: { orgId: SELLER } },
    body: { variantId, locationId, pricePaise: '100000', unit: 'BOX', stock } as never,
  });
  expect(res.response.status, JSON.stringify(res.error)).toBe(200);
  return res.data!.offer.id;
}

/** A counter sale of the offer now, as the POS books it. */
const sell = (offerId: string, quantity: number) =>
  h.service.db.transaction((tx) =>
    commerce().stock.counterSaleIn(
      tx,
      { offerId, quantity, ref: `pbl_${randomUUID()}:1` },
      counter,
    ),
  );
const giveBack = (offerId: string, quantity: number) =>
  h.service.db.transaction((tx) =>
    commerce().stock.counterReturnIn(
      tx,
      { offerId, quantity, ref: `prt_${randomUUID()}:1` },
      counter,
    ),
  );

/**
 * The design's worked example (§1): tiles at the shop, 80 on hand a month ago, 2 sold a day for
 * 30 days (4 on the last, 2 of them back): 20 on hand, 4 of them held. The warehouse has 40 and
 * sold none.
 */
async function aMonthOfSales() {
  const { tiles } = await f.setUp();
  const warehouse = await address('BLR-1');
  const shop = await address('BLR-2');
  const spare = await offerAt(tiles, warehouse, 40);
  const offer = await offerAt(tiles, shop, 80);
  for (let dayNo = 1; dayNo <= 30; dayNo += 1) {
    h.clock.advance(DAY);
    await sell(offer, dayNo === 30 ? 4 : 2);
  }
  await giveBack(offer, 2);
  await commerce().stock.reserve(
    { offerId: offer, quantity: 4, ref: `chk_${randomUUID()}:1` },
    buyer,
  );
  return { tiles, warehouse, shop, spare, offer };
}

const suggestions = (client = f.seller(), orgId = SELLER, query: Record<string, string> = {}) =>
  client.GET('/v1/orgs/{orgId}/restock/suggestions', {
    params: { path: { orgId }, query: query as never },
  });
const of = async (offerId: string) =>
  (await suggestions()).data!.suggestions.find((s) => s.offerId === offerId)!;
const drafts = (client = f.seller(), orgId = SELLER) =>
  client.GET('/v1/orgs/{orgId}/restock/drafts', { params: { path: { orgId } } });

const start = (
  body: Record<string, unknown>,
  key: string | null = randomUUID(),
  client = f.seller(),
  orgId = SELLER,
) =>
  client.POST('/v1/orgs/{orgId}/restock/drafts', {
    params: { path: { orgId }, ...(key ? { header: { 'idempotency-key': key } } : {}) },
    body: body as never,
  });
const edit = (
  draftId: string,
  body: Record<string, unknown>,
  client = f.seller(),
  orgId = SELLER,
) =>
  client.PUT('/v1/orgs/{orgId}/restock/drafts/{draftId}', {
    params: { path: { orgId, draftId } },
    body: body as never,
  });
function move(
  to: 'place' | 'close' | 'discard',
  draftId: string,
  client = f.seller(),
  orgId = SELLER,
  reference?: string,
) {
  const params = { path: { orgId, draftId } };
  if (to === 'place') {
    return client.POST('/v1/orgs/{orgId}/restock/drafts/{draftId}/place', {
      params,
      body: reference ? { reference } : {},
    });
  }
  if (to === 'close') {
    return client.POST('/v1/orgs/{orgId}/restock/drafts/{draftId}/close', { params });
  }
  return client.POST('/v1/orgs/{orgId}/restock/drafts/{draftId}/discard', { params });
}

async function stockOf(offerId: string) {
  const [row] = await h.service.db
    .select()
    .from(commercePriceItems)
    .where(eq(commercePriceItems.id, offerId));
  return { onHand: row!.stockOnHand, reserved: row!.stockReserved };
}
async function movements() {
  const [row] = await h.service.db
    .select({ n: sql<number>`count(*)::int` })
    .from(commerceStockMovements);
  return Number(row!.n);
}

describe('the switch (R10)', () => {
  it('is off by default, and on for one supplier only', async () => {
    const { offer } = await aMonthOfSales();
    expect((await suggestions()).data).toMatchObject({ enabled: false, suggestions: [] });
    const off = await start({ lines: [{ offerId: offer, quantity: 40 }] });
    expect(off.response.status).toBe(409);
    expect(off.error?.error.code).toBe('RESTOCK_OFF');

    await switchOn();
    expect((await suggestions()).data).toMatchObject({
      enabled: true,
      windowDays: 30,
      leadTimeDays: 7,
      safetyDays: 7,
      coverDays: 14,
      minHistoryDays: 14,
      minSaleDays: 3,
      oneOffSharePct: 50,
      placedCountsDays: 30,
    });
    expect(commerce().restock.terms(SELLER_TWO).enabled).toBe(false);
    const on = await start({ lines: [{ offerId: offer, quantity: 40 }] });
    expect(on.response.status, JSON.stringify(on.error)).toBe(201);
  });

  it('lets a draft already started be finished once switched off', async () => {
    const { offer } = await aMonthOfSales();
    await switchOn();
    const draft = (await start({ lines: [{ offerId: offer, quantity: 40 }] })).data!;
    await mine('enabled', false);
    expect((await start({ lines: [{ offerId: offer, quantity: 1 }] })).error?.error.code).toBe(
      'RESTOCK_OFF',
    );
    expect((await drafts()).data!.drafts.map((d) => d.id)).toEqual([draft.id]);
    expect((await move('place', draft.id)).data?.status).toBe('placed');
    expect((await move('close', draft.id)).data?.status).toBe('closed');
  });
});

describe('a suggestion and its figures (R1 to R7)', () => {
  it('comes from the offer’s own sales, returns, stock and holds, with every figure', async () => {
    const { offer, spare, shop } = await aMonthOfSales();
    await switchOn();
    const all = (await suggestions()).data!.suggestions;
    // To order first; the warehouse sold nothing.
    expect(all.map((s) => [s.offerId, s.verdict])).toEqual([
      [offer, 'order'],
      [spare, 'no_sales'],
    ]);
    expect(all[0]).toMatchObject({
      locationId: shop,
      verdict: 'order',
      suggested: 40,
      drafted: 0,
      sku: expect.stringMatching(/\S/),
      title: expect.stringMatching(/\S/),
      locationCode: 'BLR-2',
      basis: {
        windowDays: 30,
        leadTimeDays: 7,
        safetyDays: 7,
        coverDays: 14,
        historyDays: 30,
        daysCounted: 30,
        sold: 62,
        returned: 2,
        netSold: 60,
        saleDays: 30,
        oneOff: null,
        previousNetSold: 0,
        onHand: 20,
        held: 4,
        available: 16,
        inTransit: 0,
        placed: 0,
        position: 16,
        safetyStock: 14,
        reorderPoint: 28,
        orderUpTo: 56,
        daysOfStock: 8,
      },
    });
    expect(all[1]).toMatchObject({ suggested: 0, basis: { sold: 0, onHand: 40 } });
    expect((await suggestions()).data).toMatchObject({ truncated: false, openDraftsMax: 20 });
    // One address only.
    const there = (await suggestions(f.seller(), SELLER, { locationId: shop })).data!;
    expect(there.suggestions.map((s) => s.offerId)).toEqual([offer]);
  });

  it('counts a branch transfer on the way as coming, and follows the supplier’s settings', async () => {
    const { offer, spare, shop } = await aMonthOfSales();
    await switchOn();
    await setting('commerce.transfers.enabled', true, `party:${SELLER}`);
    const sent = await f.seller().POST('/v1/orgs/{orgId}/stock-transfers', {
      params: { path: { orgId: SELLER }, header: { 'idempotency-key': randomUUID() } },
      body: { fromOfferId: spare, toLocationId: shop, quantity: 6 },
    });
    expect(sent.response.status, JSON.stringify(sent.error)).toBe(201);
    expect(await of(offer)).toMatchObject({
      suggested: 34,
      basis: { inTransit: 6, position: 22 },
    });

    // This supplier's goods take two weeks: 28 during the lead, up to 56 + 14.
    await mine('lead_time_days', 14);
    expect(await of(offer)).toMatchObject({
      suggested: 48,
      basis: { leadTimeDays: 14, reorderPoint: 42, orderUpTo: 70 },
    });
    // Another supplier keeps the default.
    expect(commerce().restock.terms(SELLER_TWO).leadTimeDays).toBe(7);
  });

  it('suggests nothing without the least history or days with a sale (RS3)', async () => {
    const { offer } = await aMonthOfSales();
    await switchOn();
    await mine('min_history_days', 60);
    expect(await of(offer)).toMatchObject({ verdict: 'no_history', suggested: 0 });
    await mine('min_history_days', 14);
    await mine('min_sale_days', 31);
    expect(await of(offer)).toMatchObject({
      verdict: 'sparse',
      suggested: 0,
      basis: { saleDays: 30 },
    });
  });

  it('leaves a project’s one-off day out of the rate and names it (R5)', async () => {
    const { tiles } = await f.setUp();
    const shop = await address('BLR-2');
    const offer = await offerAt(tiles, shop, 500);
    for (let dayNo = 1; dayNo <= 20; dayNo += 1) {
      h.clock.advance(DAY);
      await sell(offer, dayNo === 10 ? 300 : 2);
    }
    await switchOn();
    const s = await of(offer);
    expect(s.basis).toMatchObject({ sold: 338, netSold: 38, daysCounted: 19, saleDays: 20 });
    expect(s.basis.oneOff?.units).toBe(300);
    await mine('one_off_share_pct', 100);
    expect((await of(offer)).basis).toMatchObject({ oneOff: null, netSold: 338, daysCounted: 20 });
  });

  it('keeps this window apart from the one before, and forgets what is older (R7)', async () => {
    const { tiles } = await f.setUp();
    const offer = await offerAt(tiles, await address('BLR-2'), 500);
    // 9 a day for five days, long ago; 3 a day for ten days; then 1 a day for the last three.
    for (let dayNo = 1; dayNo <= 70; dayNo += 1) {
      h.clock.advance(DAY);
      if (dayNo <= 5) await sell(offer, 9);
      else if (dayNo > 20 && dayNo <= 30) await sell(offer, 3);
      else if (dayNo === 30 + 5) await giveBack(offer, 4);
      else if (dayNo > 67) await sell(offer, 1);
    }
    await switchOn();
    // The last 30 days hold three sales; in the 30 before them 30 sold and 4 came back; the
    // first five days are older than both.
    expect((await of(offer)).basis).toMatchObject({
      sold: 3,
      returned: 0,
      saleDays: 3,
      previousNetSold: 26,
      historyDays: 70,
    });
  });

  it('counts days as India’s: two sales an hour apart across midnight there are two days', async () => {
    const { tiles } = await f.setUp();
    const offer = await offerAt(tiles, await address('BLR-2'), 50);
    // The harness starts at 06:00 UTC: 18:00 UTC is 23:30 in India, 19:00 UTC half past midnight.
    h.clock.advance(12 * 3_600_000);
    await sell(offer, 1);
    h.clock.advance(3_600_000);
    await sell(offer, 1);
    await switchOn();
    await mine('min_history_days', 0);
    expect((await of(offer)).basis).toMatchObject({ sold: 2, saleDays: 2 });
  });
});

describe('a draft purchase (R8, R9)', () => {
  it('starts once per key, keeping each line’s suggestion and figures', async () => {
    const { offer, spare } = await aMonthOfSales();
    await switchOn();
    const key = randomUUID();
    const body = {
      lines: [
        { offerId: offer, quantity: 48 },
        { offerId: spare, quantity: 5 },
      ],
      supplierName: '  Kajaria Distributors, Hosur  ',
      note: 'Ask for the Diwali scheme',
    };
    const first = await start(body, key);
    expect(first.response.status, JSON.stringify(first.error)).toBe(201);
    const again = await start(body, key);
    expect(again.response.status).toBe(201);
    expect(again.data!.id).toBe(first.data!.id);
    expect(await h.service.db.select().from(commerceRestockDrafts)).toHaveLength(1);

    expect(first.data).toMatchObject({
      status: 'draft',
      supplierName: 'Kajaria Distributors, Hosur',
      reference: null,
      note: 'Ask for the Diwali scheme',
      version: 1,
      placed: null,
      closed: null,
      discarded: null,
    });
    expect(first.data!.lines).toMatchObject([
      {
        offerId: offer,
        locationCode: 'BLR-2',
        quantity: 48,
        verdict: 'order',
        suggested: 40,
        basis: { netSold: 60, position: 16, orderUpTo: 56 },
      },
      { offerId: spare, quantity: 5, verdict: 'no_sales', suggested: 0 },
    ]);
    // Shown as being drafted, never counted as coming.
    expect(await of(offer)).toMatchObject({ suggested: 40, drafted: 48, basis: { placed: 0 } });

    expect((await start(body, null)).error?.error.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
    const twice = await start({
      lines: [
        { offerId: offer, quantity: 1 },
        { offerId: offer, quantity: 2 },
      ],
    });
    expect([twice.response.status, twice.error?.error.code]).toEqual([
      422,
      'RESTOCK_DRAFT_INVALID',
    ]);
  });

  it('refuses a product whose stock is not tracked', async () => {
    const { tiles } = await aMonthOfSales();
    await switchOn();
    const untracked = await offerAt(tiles, await address('BLR-3'), null);
    const res = await start({ lines: [{ offerId: untracked, quantity: 3 }] });
    expect([res.response.status, res.error?.error.code]).toEqual([409, 'STOCK_UNTRACKED']);
    expect((await suggestions()).data!.suggestions.map((s) => s.offerId)).not.toContain(untracked);
  });

  it('is edited under its version: units and removal, never a new product', async () => {
    const { offer, spare } = await aMonthOfSales();
    await switchOn();
    const draft = (
      await start({
        lines: [
          { offerId: offer, quantity: 40 },
          { offerId: spare, quantity: 5 },
        ],
      })
    ).data!;
    const kept = draft.lines[0]!.basis;

    const edited = await edit(draft.id, {
      version: 1,
      lines: [{ offerId: offer, quantity: 36 }],
      reference: 'PO-2291',
    });
    expect(edited.response.status, JSON.stringify(edited.error)).toBe(200);
    expect(edited.data).toMatchObject({ version: 2, reference: 'PO-2291', supplierName: null });
    expect(edited.data!.lines).toEqual([{ ...draft.lines[0], quantity: 36 }]);
    expect(edited.data!.lines[0]!.basis).toEqual(kept);

    const stale = await edit(draft.id, { version: 1, lines: [{ offerId: offer, quantity: 1 }] });
    expect([stale.response.status, stale.error?.error.code]).toEqual([
      409,
      'RESTOCK_DRAFT_CHANGED',
    ]);
    const added = await edit(draft.id, { version: 2, lines: [{ offerId: spare, quantity: 1 }] });
    expect([added.response.status, added.error?.error.code]).toEqual([
      422,
      'RESTOCK_DRAFT_INVALID',
    ]);
  });

  it('is placed, counts as coming, is closed or discarded, and never moves stock (RS2)', async () => {
    const { offer } = await aMonthOfSales();
    await switchOn();
    const before = { stock: await stockOf(offer), movements: await movements() };
    const draft = (await start({ lines: [{ offerId: offer, quantity: 40 }] })).data!;
    const fewer = await edit(draft.id, { version: 1, lines: [{ offerId: offer, quantity: 36 }] });
    expect(fewer.response.status, JSON.stringify(fewer.error)).toBe(200);

    const placed = await move('place', draft.id, f.seller(), SELLER, 'PO-2291');
    expect(placed.data).toMatchObject({ status: 'placed', reference: 'PO-2291', version: 3 });
    expect(placed.data!.placed?.by).toBeTruthy();
    // 16 free + 36 coming is above the reorder point of 28.
    expect(await of(offer)).toMatchObject({
      verdict: 'enough',
      suggested: 0,
      drafted: 0,
      basis: { placed: 36, position: 52 },
    });
    // Placed once; a placed draft is no longer edited.
    expect((await move('place', draft.id)).error?.error.code).toBe('RESTOCK_DRAFT_DONE');
    const late = await edit(draft.id, { version: 3, lines: [{ offerId: offer, quantity: 1 }] });
    expect(late.error?.error.code).toBe('RESTOCK_DRAFT_DONE');

    expect((await move('close', draft.id)).data).toMatchObject({ status: 'closed', version: 4 });
    expect(await of(offer)).toMatchObject({ verdict: 'order', suggested: 40 });
    expect((await move('discard', draft.id)).error?.error.code).toBe('RESTOCK_DRAFT_DONE');

    const dropped = (await start({ lines: [{ offerId: offer, quantity: 9 }] })).data!;
    expect((await move('close', dropped.id)).error?.error.code).toBe('RESTOCK_DRAFT_DONE');
    expect((await move('discard', dropped.id)).data?.status).toBe('discarded');
    expect((await of(offer)).drafted).toBe(0);

    // Nothing was bought or moved: the same counts, not one movement more.
    expect({ stock: await stockOf(offer), movements: await movements() }).toEqual(before);
    const audited = await h.service.db
      .select({ action: auditLog.action })
      .from(auditLog)
      .where(like(auditLog.action, 'commerce.restock_draft.%'));
    expect(audited.map((a) => a.action).sort()).toEqual([
      'commerce.restock_draft.closed',
      'commerce.restock_draft.discarded',
      'commerce.restock_draft.edited',
      'commerce.restock_draft.placed',
      'commerce.restock_draft.started',
      'commerce.restock_draft.started',
    ]);
    // Open ones first, then the newest.
    expect((await drafts()).data!.drafts.map((d) => d.status)).toEqual(['discarded', 'closed']);
  });

  it('stops counting a placed draft as coming after the supplier’s days (R4)', async () => {
    const { offer } = await aMonthOfSales();
    await switchOn();
    const draft = (await start({ lines: [{ offerId: offer, quantity: 36 }] })).data!;
    await move('place', draft.id);
    h.clock.advance(29 * DAY);
    expect((await of(offer)).basis.placed).toBe(36);
    h.clock.advance(2 * DAY);
    expect((await of(offer)).basis.placed).toBe(0);
    // Still listed as placed, for the person to close.
    expect((await drafts()).data!.drafts.map((d) => d.status)).toEqual(['placed']);
  });

  it('refuses another draft once the supplier’s open drafts are full (R12)', async () => {
    const { offer } = await aMonthOfSales();
    await switchOn();
    await mine('open_drafts_max', 2);
    const one = (await start({ lines: [{ offerId: offer, quantity: 1 }] })).data!;
    const two = (await start({ lines: [{ offerId: offer, quantity: 2 }] })).data!;
    await move('place', two.id);
    const full = await start({ lines: [{ offerId: offer, quantity: 3 }] });
    expect([full.response.status, full.error?.error.code]).toEqual([409, 'RESTOCK_DRAFTS_FULL']);
    await move('discard', one.id);
    const room = await start({ lines: [{ offerId: offer, quantity: 3 }] });
    expect(room.response.status, JSON.stringify(room.error)).toBe(201);
  });
});

describe('each supplier its own (RS4, R11)', () => {
  it('keeps another seller’s offers, suggestions and drafts absent; members only read', async () => {
    const { offer } = await aMonthOfSales();
    await switchOn();
    await switchOn(SELLER_TWO);
    await f.sellerParty(SELLER_TWO, { legalName: 'Second Seller LLP' }, { approve: true });
    const draft = (await start({ lines: [{ offerId: offer, quantity: 40 }] })).data!;

    // The rival sees nothing of ours under its own organisation.
    expect((await suggestions(rival(), SELLER_TWO)).data).toMatchObject({
      enabled: true,
      suggestions: [],
    });
    expect((await drafts(rival(), SELLER_TWO)).data!.drafts).toEqual([]);
    // It names our offer and our draft under its own organisation: absent.
    const ours = await start(
      { lines: [{ offerId: offer, quantity: 1 }] },
      randomUUID(),
      rival(),
      SELLER_TWO,
    );
    expect(ours.response.status).toBe(404);
    const body = { version: 1, lines: [{ offerId: offer, quantity: 1 }] };
    expect((await edit(draft.id, body, rival(), SELLER_TWO)).response.status).toBe(404);
    for (const to of ['place', 'close', 'discard'] as const) {
      expect((await move(to, draft.id, rival(), SELLER_TWO)).response.status).toBe(404);
    }
    // Our organisation's paths are not its to use.
    expect((await suggestions(rival(), SELLER)).response.status).toBe(403);
    expect((await drafts(rival(), SELLER)).response.status).toBe(403);
    expect(
      (await start({ lines: [{ offerId: offer, quantity: 1 }] }, randomUUID(), rival())).response
        .status,
    ).toBe(403);
    expect((await edit(draft.id, body, rival())).response.status).toBe(403);
    expect((await move('place', draft.id, rival())).response.status).toBe(403);

    // A member sees what to order and what was drafted, and changes nothing.
    expect((await suggestions(member())).data!.suggestions[0]).toMatchObject({ offerId: offer });
    expect((await drafts(member())).data!.drafts.map((d) => d.id)).toEqual([draft.id]);
    expect(
      (await start({ lines: [{ offerId: offer, quantity: 1 }] }, randomUUID(), member())).response
        .status,
    ).toBe(403);
    expect((await edit(draft.id, body, member())).response.status).toBe(403);
    for (const to of ['place', 'close', 'discard'] as const) {
      expect((await move(to, draft.id, member())).response.status).toBe(403);
    }
    // No one signed in reads nothing.
    expect((await suggestions(h.client())).response.status).toBe(401);
    expect((await drafts()).data!.drafts[0]).toMatchObject({ status: 'draft', version: 1 });
  });
});
