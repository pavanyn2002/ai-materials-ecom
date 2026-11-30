// A business's BOQs and sites (docs/design/boq.md B11, purchasing.md P1, P2; plan TD-02 item 1,
// owner's decision 2026-11-08): made for the session's active organisation by a member who prepares
// its purchases, read by its members and by nobody else; a site the business's own and open; each
// member carting into their own cart, rows another member carted left to them; rows bought for the
// business counted as ordered; erasure taking a person's own BOQs and leaving the business's.
import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { auditLog, commerceBoqImports, commerceCartLines } from './schema';
import { commercePersonalData } from '../src/modules/commerce';
import { SITE } from './commerce-fixtures';
import { ORG_T, PRINCIPALS, STALE_SESSIONS, startHarness, type Harness } from './harness';
import { CONTACT, marketplaceFixtures } from './marketplace-fixtures';
import { DESIGN_FIRM } from './trade-fixtures';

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
  STALE_SESSIONS.clear();
});

const owner = () => h.client('trade-owner');
const purchaser = () => h.client('trade-purchaser');
const member = () => h.client('trade-member');
/** The firm owner's own session, with their household active: no say over the firm's BOQs. */
const asPerson = () => h.client('household-owner');
const PURCHASER_ID = (PRINCIPALS['trade-purchaser'] as { userId: string }).userId;
const at = (orgId: string) => ({ params: { path: { orgId } } });
const path = (id: string) => ({ params: { path: { id } } });
const TILE_ROW = { item: 'Grey floor tile TILE-600-GRY', quantity: '12', unit: 'boxes' };

const make = (who: ReturnType<typeof owner>, body: Record<string, unknown>) =>
  who.POST('/v1/boqs', {
    params: { header: { 'idempotency-key': randomUUID() } },
    body: { name: 'Villa C', rows: [TILE_ROW], ...body } as never,
  });

async function site(name: string, who = owner()) {
  const res = await who.POST('/v1/orgs/{orgId}/procurement-contexts', {
    ...at(ORG_T),
    body: { name },
  });
  expect(res.response.status, JSON.stringify(res.error)).toBe(201);
  return res.data!;
}

async function firmBoq(body: Record<string, unknown> = {}, who = purchaser()) {
  const res = await make(who, { orgId: ORG_T, ...body });
  expect(res.response.status, JSON.stringify(res.error)).toBe(201);
  return res.data!;
}

describe('who may make and see a business’s BOQ (B11, P1)', () => {
  it('lets a purchaser make one for the firm’s site, members read it, and no one else', async () => {
    const villa = await site('Whitefield villa, block C');
    const boq = await firmBoq({ contextId: villa.id });
    expect(boq).toMatchObject({ buyerOrgId: ORG_T, procurementContextId: villa.id });

    // The firm's members read it and its list; only those who prepare change it.
    expect((await member().GET('/v1/boqs/{id}', path(boq.id))).response.status).toBe(200);
    const firmList = await member().GET('/v1/boqs', { params: { query: { orgId: ORG_T } } });
    expect(firmList.data?.boqs.map((b) => [b.id, b.procurementContextId])).toEqual([
      [boq.id, villa.id],
    ]);
    const fix = member().PUT('/v1/boqs/{id}/rows/{rowNo}', {
      params: { path: { id: boq.id, rowNo: 1 } },
      body: { leftOut: true },
    });
    expect((await fix).response.status).toBe(404);
    expect((await member().DELETE('/v1/boqs/{id}', path(boq.id))).response.status).toBe(404);
    const memberMakes = await make(member(), { orgId: ORG_T });
    expect(memberMakes.response.status).toBe(403);
    expect(memberMakes.error).toMatchObject({ error: { code: 'FORBIDDEN' } });

    // Another owner of the firm works on it; the BOQ is not anyone's own.
    const fixed = await owner().PUT('/v1/boqs/{id}/rows/{rowNo}', {
      params: { path: { id: boq.id, rowNo: 1 } },
      body: { leftOut: true },
    });
    expect(fixed.response.status, JSON.stringify(fixed.error)).toBe(200);
    expect((await purchaser().GET('/v1/boqs')).data?.boqs).toEqual([]);
    expect((await owner().GET('/v1/boqs')).data?.boqs).toEqual([]);

    // The owner as a person (another active organisation), and another business: nothing.
    expect((await asPerson().GET('/v1/boqs/{id}', path(boq.id))).response.status).toBe(404);
    const otherList = await asPerson().GET('/v1/boqs', { params: { query: { orgId: ORG_T } } });
    expect(otherList.response.status).toBe(403);
    expect((await h.client('org-owner').GET('/v1/boqs/{id}', path(boq.id))).response.status).toBe(
      404,
    );

    // The making is audited with its owner.
    const [made] = await h.service.db
      .select()
      .from(auditLog)
      .where(eq(auditLog.action, 'commerce.boq.made'));
    expect(made?.after).toMatchObject({ buyerOrgId: ORG_T, procurementContextId: villa.id });
  });

  it('looks at a cached session again when it predates the switch to the business', async () => {
    const boq = await firmBoq();
    // The purchaser's cached session still has no business active, as before the switch.
    STALE_SESSIONS.set('trade-purchaser', {
      kind: 'user',
      userId: PURCHASER_ID,
      sessionId: 'ses_trade_purchaser',
      memberships: [{ orgId: ORG_T, kind: 'trade_buyer', role: 'purchaser' }],
      permissions: [],
    });
    const list = await purchaser().GET('/v1/boqs', { params: { query: { orgId: ORG_T } } });
    expect(list.response.status, JSON.stringify(list.error)).toBe(200);
    expect(list.data?.boqs.map((b) => b.id)).toEqual([boq.id]);
    expect((await purchaser().GET('/v1/boqs/{id}', path(boq.id))).response.status).toBe(200);
    // Someone the fresh look does not let in is still refused.
    expect((await asPerson().GET('/v1/boqs/{id}', path(boq.id))).response.status).toBe(404);
  });

  it('names the kept file to its maker only', async () => {
    const boq = await firmBoq();
    await h.service.db
      .update(commerceBoqImports)
      .set({ sourceMediaId: 'med_01M4T000000000000000000X01' })
      .where(eq(commerceBoqImports.id, boq.id));
    const mine = await purchaser().GET('/v1/boqs/{id}', path(boq.id));
    expect(mine.data?.sourceMediaId).toBe('med_01M4T000000000000000000X01');
    expect((await member().GET('/v1/boqs/{id}', path(boq.id))).data?.sourceMediaId).toBeNull();
  });

  it('keeps a person’s own BOQs apart from the firm’s they made', async () => {
    const own = await make(asPerson(), {});
    expect(own.response.status, JSON.stringify(own.error)).toBe(201);
    const firm = await firmBoq({}, owner());
    expect(own.data).toMatchObject({ buyerOrgId: null, procurementContextId: null });
    expect((await asPerson().GET('/v1/boqs')).data?.boqs.map((b) => b.id)).toEqual([own.data!.id]);
    const firmList = await owner().GET('/v1/boqs', { params: { query: { orgId: ORG_T } } });
    expect(firmList.data?.boqs.map((b) => b.id)).toEqual([firm.id]);
    // The same person, as the firm's owner, still reaches their own BOQ (it is theirs).
    expect((await owner().GET('/v1/boqs/{id}', path(own.data!.id))).response.status).toBe(200);
  });

  it('refuses a site that is not the firm’s open one, and a site on a person’s BOQ', async () => {
    const villa = await site('Villa C');
    const closed = await owner().PATCH('/v1/orgs/{orgId}/procurement-contexts/{contextId}', {
      params: { path: { orgId: ORG_T, contextId: villa.id } },
      body: { status: 'closed' },
    });
    expect(closed.data?.status).toBe('closed');
    const onClosed = await make(purchaser(), { orgId: ORG_T, contextId: villa.id });
    expect(onClosed.response.status).toBe(422);
    expect(onClosed.error).toMatchObject({ error: { code: 'CONTEXT_INVALID' } });
    const unknown = await make(purchaser(), {
      orgId: ORG_T,
      contextId: 'pcx_01M4T000000000000000000X01',
    });
    expect(unknown.error).toMatchObject({ error: { code: 'CONTEXT_INVALID' } });
    const open = await site('Villa D');
    const personalSite = await make(asPerson(), { contextId: open.id });
    expect(personalSite.response.status).toBe(422);
    expect(personalSite.error).toMatchObject({ error: { code: 'BOQ_INVALID' } });
  });
});

describe('a business’s sites (P2)', () => {
  it('opens, renames, closes and reopens a site, one open site per name', async () => {
    const villa = await site('Villa C', purchaser());
    expect(villa).toMatchObject({
      kind: 'standalone',
      projectId: null,
      status: 'open',
      createdBy: PURCHASER_ID,
    });
    const twin = await purchaser().POST('/v1/orgs/{orgId}/procurement-contexts', {
      ...at(ORG_T),
      body: { name: '  villa c ' },
    });
    expect(twin.response.status).toBe(409);
    expect(twin.error).toMatchObject({ error: { code: 'CONTEXT_NAME_TAKEN' } });
    const change = (contextId: string, body: Record<string, unknown>) =>
      owner().PATCH('/v1/orgs/{orgId}/procurement-contexts/{contextId}', {
        params: { path: { orgId: ORG_T, contextId } },
        body: body as never,
      });
    expect((await change(villa.id, { status: 'closed' })).data?.status).toBe('closed');
    const again = await site('Villa C');
    // Reopening the first while the second is open clashes on the name.
    expect((await change(villa.id, { status: 'open' })).response.status).toBe(409);
    expect((await change(villa.id, { name: 'Villa C (2025)', status: 'open' })).data).toMatchObject(
      { name: 'Villa C (2025)', status: 'open' },
    );
    expect((await change(again.id, {})).response.status).toBe(422);

    const list = await member().GET('/v1/orgs/{orgId}/procurement-contexts', at(ORG_T));
    expect(list.data?.contexts.map((c) => c.name).sort()).toEqual(['Villa C', 'Villa C (2025)']);
    // Members read the sites; preparing them is not theirs.
    const memberOpens = await member().POST('/v1/orgs/{orgId}/procurement-contexts', {
      ...at(ORG_T),
      body: { name: 'Villa E' },
    });
    expect(memberOpens.response.status).toBe(403);
    // Another business's session reaches none of them.
    const other = await h
      .client('org-owner')
      .GET('/v1/orgs/{orgId}/procurement-contexts', at(ORG_T));
    expect(other.response.status).toBe(403);
  });

  it('opens a job’s site only for a project the firm is contracted for', async () => {
    const res = await owner().POST('/v1/orgs/{orgId}/procurement-contexts', {
      ...at(ORG_T),
      body: { name: 'A job', projectId: 'prj_01M4T000000000000000000X01' },
    });
    expect(res.response.status).toBe(422);
    expect(res.error).toMatchObject({ error: { code: 'CONTEXT_INVALID' } });
  });
});

/** The firm verified by Network with a trade tier, and buying for itself from the cart (T1). */
async function verifiedFirm() {
  for (const [tier, discountBps] of [
    ['silver', 300],
    ['gold', 1000],
    ['platinum', 1500],
  ] as const) {
    const res = await m.admin().POST('/admin/pricing/trade-tiers', {
      body: { tier, scope: 'default', discountBps, effectiveFrom: h.clock.now().toISOString() },
    });
    expect(res.response.status, JSON.stringify(res.error)).toBe(201);
  }
  await owner().PUT('/v1/orgs/{orgId}/network', { ...at(ORG_T), body: DESIGN_FIRM as never });
  await owner().POST('/v1/orgs/{orgId}/network/submit', at(ORG_T));
  const approved = await h.client('staff-ops').POST('/admin/network/parties/{orgId}/decision', {
    ...at(ORG_T),
    body: { decision: 'approve', note: 'GST and PAN checked.', tradeTier: 'gold' },
  });
  expect(approved.response.status, JSON.stringify(approved.error)).toBe(200);
  const chosen = await owner().PUT('/v1/cart/buyer', { body: { orgId: ORG_T } });
  expect(chosen.response.status, JSON.stringify(chosen.error)).toBe(200);
}

describe('a business’s BOQ into its members’ carts (B5, B8, B11)', () => {
  const toCart = (who: ReturnType<typeof owner>, id: string) =>
    who.POST('/v1/boqs/{id}/cart', { ...path(id), body: { city: 'Bengaluru' } });
  const lineOf = async (customerId: string, variantId: string) =>
    (
      await h.service.db
        .select()
        .from(commerceCartLines)
        .where(eq(commerceCartLines.customerId, customerId))
    ).find((l) => l.variantId === variantId);

  it('carts into the member’s own cart and leaves rows another member carted to them', async () => {
    const set = await m.market();
    const boq = await firmBoq();
    const first = await toCart(purchaser(), boq.id);
    expect(first.response.status, JSON.stringify(first.error)).toBe(200);
    expect(first.data?.added.map((a) => a.rowNo)).toEqual([1]);
    expect((await lineOf(PURCHASER_ID, set.tiles))?.quantity).toBe(12);
    // A member who only reads may not cart it.
    expect((await toCart(member(), boq.id)).response.status).toBe(404);

    // The owner's add finds the row on the purchaser's line: reported, and their line untouched.
    const second = await toCart(owner(), boq.id);
    expect(second.response.status, JSON.stringify(second.error)).toBe(200);
    expect(second.data).toMatchObject({
      added: [],
      skipped: [{ rowNo: 1, code: 'in_other_cart' }],
    });
    expect((await lineOf(PURCHASER_ID, set.tiles))?.quantity).toBe(12);
    const ownerId = (PRINCIPALS['trade-owner'] as { userId: string }).userId;
    expect(await lineOf(ownerId, set.tiles)).toBeUndefined();
  });

  it('counts rows bought for the business as ordered', async () => {
    const set = await m.market();
    await verifiedFirm();
    const boq = await firmBoq({}, owner());
    const carted = await toCart(owner(), boq.id);
    expect(carted.data?.added.map((a) => a.variantId)).toEqual([set.tiles]);
    const placed = await owner().POST('/v1/checkouts', {
      params: { header: { 'idempotency-key': randomUUID() } },
      body: { addressId: SITE, contact: CONTACT } as never,
    });
    expect(placed.response.status, JSON.stringify(placed.error)).toBe(201);
    expect(placed.data?.checkout.buyer).toMatchObject({ orgId: ORG_T });
    await m.pay(placed.data!.checkout);
    const read = await member().GET('/v1/boqs/{id}', path(boq.id));
    expect(read.data?.rows[0]?.progress).toBe('ordered');
  });
});

describe('erasure (data rights, B11)', () => {
  it('takes the person’s own BOQs and leaves the business’s they made', async () => {
    const firm = await firmBoq();
    const own = await make(purchaser(), {});
    expect(own.response.status, JSON.stringify(own.error)).toBe(201);
    const commerce = commercePersonalData({ db: h.service.db, clock: h.clock });
    const records = await commerce.export(PURCHASER_ID);
    expect((records.boq_imports as { id: string }[]).map((b) => b.id)).toEqual([own.data!.id]);
    const context = { requestId: 'dsr_01M4T0000000000000000TD02B1', at: h.clock.now() };
    await commerce.erase(PURCHASER_ID, context);
    const left = await h.service.db.select().from(commerceBoqImports);
    expect(left.map((b) => [b.id, b.buyerOrgId])).toEqual([[firm.id, ORG_T]]);
    expect((await member().GET('/v1/boqs/{id}', path(firm.id))).response.status).toBe(200);
  });
});
