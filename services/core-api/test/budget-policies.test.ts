// A business's budget policy (docs/design/purchasing.md §10.8; plan TD-14, the owner's answers
// to Q20 to Q25, 2026-11-13: customisable, with the lane's defaults): kept by its owners in
// versions, the platform's settings until it saves one; budgets counting goods, or with each
// order's freight and approved extras, or all of that with GST; waiting requests shown with a
// warning or held in the order asked; an overspend for one named request or the budget's version;
// approvers setting budgets for their sites within their limit; a purchase over a budget refused,
// or placed and recorded; receivers kept from deciding overspends unless allowed. Nothing crosses
// businesses.
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { auditLog, commerceCartBuyers, commerceOrderExtras, materialsOrders } from './schema';
import { gstOn } from '../src/modules/commerce';
import {
  at,
  budgetFixtures,
  code,
  details,
  MEMBER_ID,
  OWNER_ID,
  RECEIVER_ID,
  TWELVE_LISTED,
} from './budget-fixtures';
import { SELLER } from './commerce-fixtures';
import { ORG_T, STALE_SESSIONS, startHarness, type Harness } from './harness';

let h: Harness;
const {
  m,
  owner,
  partner,
  purchaser,
  member,
  receiver,
  stranger,
  firmWithSite,
  setting,
  setBudget,
  budget,
  figures,
  addLine,
  buyForFirm,
  checkOut,
  policy,
  readBudgetPolicy,
  saveBudgetPolicy,
  budgetPolicy,
  asked,
  decide,
  take,
  impact,
  askOverspend,
  decideOverspend,
} = budgetFixtures(() => h);

beforeAll(async () => {
  h = await startHarness();
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.reset();
  await h.service.db.delete(commerceCartBuyers);
  m.reset();
  STALE_SESSIONS.clear();
});

/**
 * The freight TD-09 froze on a seller order, as a carrier quoted it (₹400 and 18% GST): the test
 * market's site checkout has none, so the order is given it as placing would have. The order's
 * terms are frozen by a trigger; the fixture moves them past it in one transaction.
 */
async function withFreight(orderId: string) {
  return h.service.db.transaction(async (tx) => {
    await tx.execute(
      sql`alter table materials_orders disable trigger materials_orders_terms_frozen`,
    );
    const [order] = await tx
      .update(materialsOrders)
      .set({ freightPaise: 40_000n, freightGstRateBps: 1800, freightGstPaise: 7_200n })
      .where(eq(materialsOrders.id, orderId))
      .returning();
    await tx.execute(
      sql`alter table materials_orders enable trigger materials_orders_terms_frozen`,
    );
    return order!;
  });
}

const audited = async (action: string) =>
  h.service.db
    .select({ aggregateId: auditLog.aggregateId, after: auditLog.after })
    .from(auditLog)
    .where(eq(auditLog.action, action));

describe('a business keeps its own budget policy (§10.8)', () => {
  it('reads the platform’s defaults until an owner saves one, on the version seen', async () => {
    await firmWithSite();
    const first = await readBudgetPolicy(purchaser());
    expect(first.data).toMatchObject({
      version: 0,
      basis: 'delivered',
      waitingRequests: 'shown',
      overspendScope: 'request',
      setBy: 'owners',
      overBudget: 'refuse',
      receiversDecide: false,
      enforced: true,
      mayChange: false,
      maySetBudgets: false,
    });
    // Ops' defaults reach a business that has not chosen.
    await setting('commerce.budgets.basis', 'goods');
    expect((await readBudgetPolicy()).data).toMatchObject({ basis: 'goods', mayChange: true });

    const body = { ...first.data!, basis: 'delivered_with_gst' as const, version: 0 };
    const choices = {
      basis: body.basis,
      waitingRequests: body.waitingRequests,
      overspendScope: body.overspendScope,
      setBy: body.setBy,
      overBudget: body.overBudget,
      receiversDecide: body.receiversDecide,
    };
    // Only an owner of this business saves it.
    expect((await saveBudgetPolicy(purchaser(), { ...choices, version: 0 })).response.status).toBe(
      403,
    );
    expect((await saveBudgetPolicy(stranger(), { ...choices, version: 0 })).response.status).toBe(
      403,
    );
    expect((await readBudgetPolicy(stranger())).response.status).toBe(403);
    const saved = await saveBudgetPolicy(owner(), { ...choices, version: 0 });
    expect(saved.data).toMatchObject({ version: 1, basis: 'delivered_with_gst' });
    // Saved by someone who saw an older version: refused.
    const behind = await saveBudgetPolicy(partner(), { ...choices, basis: 'goods', version: 0 });
    expect([behind.response.status, code(behind)]).toEqual([409, 'BUDGET_POLICY_CHANGED']);
    // The business's own choice outlives a change of the platform's default.
    await setting('commerce.budgets.basis', 'delivered');
    expect((await readBudgetPolicy()).data?.basis).toBe('delivered_with_gst');
    expect(await audited('commerce.budget_policy.saved')).toEqual([
      { aggregateId: ORG_T, after: { version: 1, ...choices } },
    ]);
  });
});

describe('what a budget counts (Q20)', () => {
  it('counts goods, then freight and approved extras, then all with GST, at every stage', async () => {
    const { site, tiles } = await firmWithSite();
    await policy();
    const whole = await budget(site.id, '50000000');
    // Requested: a request knows its goods and their GST (18%), not yet any freight.
    await budgetPolicy({ basis: 'delivered_with_gst' });
    const { purchaseId, approvalId } = await asked(site.id, tiles);
    const withGst = BigInt(TWELVE_LISTED) + gstOn(BigInt(TWELVE_LISTED), 1800);
    expect((await figures(whole.id)).requestedPaise).toBe(String(withGst));
    await budgetPolicy({ basis: 'delivered' });
    expect((await figures(whole.id)).requestedPaise).toBe(TWELVE_LISTED);

    expect((await decide(partner(), approvalId)).response.status).toBe(200);
    expect((await take(owner(), purchaseId)).response.status).toBe(200);
    const placed = await checkOut(owner(), site.id);
    expect(placed.response.status, JSON.stringify(placed.error)).toBe(201);
    const order = await withFreight(placed.data!.checkout.orders[0]!.id);
    const goods = order!.taxablePaise;
    const goodsTax = order!.amountPaise - order!.taxablePaise;
    const freight = order!.freightPaise;
    const freightTax = order!.freightGstPaise;
    expect((await figures(whole.id)).committedPaise).toBe(String(goods + freight));

    // An extra the buyer approved after placing (TD-09 F6) joins its order's charges.
    await h.service.db.insert(commerceOrderExtras).values({
      id: 'oxc_01M4T00000000000000EXTRA1',
      orderId: order!.id,
      sellerOrgId: SELLER,
      customerId: order!.customerId,
      kind: 'unloading',
      amountPaise: 50_000n,
      reason: 'Carried to the 3rd floor by hand.',
      status: 'approved',
      proposedBy: 'usr_01M4T0000000000000SELLER1',
      proposedAt: h.clock.now(),
      decidedBy: OWNER_ID,
      decidedAt: h.clock.now(),
      updatedAt: h.clock.now(),
    });
    expect((await figures(whole.id)).committedPaise).toBe(String(goods + freight + 50_000n));
    await budgetPolicy({ basis: 'delivered_with_gst' });
    const extraTax = gstOn(50_000n, order!.freightGstRateBps);
    expect((await figures(whole.id)).committedPaise).toBe(
      String(goods + goodsTax + freight + freightTax + 50_000n + extraTax),
    );
    await budgetPolicy({ basis: 'goods' });
    expect(await figures(whole.id)).toMatchObject({
      basis: 'goods',
      committedPaise: String(goods),
      requestedPaise: '0',
      approvedPaise: '0',
    });
  });

  it('refuses a checkout that the freight already committed leaves no room for', async () => {
    const { site, tiles } = await firmWithSite();
    // Room for 13 boxes at the tier's ₹900, not for their freight as well.
    const whole = await budget(site.id, '1170000');
    await buyForFirm(owner());
    await addLine(owner(), tiles, 12);
    const first = await checkOut(owner(), site.id);
    expect(first.response.status, JSON.stringify(first.error)).toBe(201);
    await m.pay(first.data!.checkout);
    await withFreight(first.data!.checkout.orders[0]!.id);
    expect((await figures(whole.id)).committedPaise).toBe('1120000');
    await addLine(owner(), tiles, 1);
    const over = await checkOut(owner(), site.id);
    expect([over.response.status, code(over)]).toEqual([409, 'BUDGET_EXCEEDED']);
    expect(details(over)?.budgets?.[0]).toMatchObject({
      chargePaise: '90000',
      overPaise: '40000',
    });
    await budgetPolicy({ basis: 'goods' });
    expect((await checkOut(owner(), site.id)).response.status).toBe(201);
  });
});

describe('a purchase over a budget, refused or only warned of (Q24)', () => {
  it('places it, records it and shows the budget over where the business warns', async () => {
    const { site, tiles } = await firmWithSite();
    await policy();
    await budgetPolicy({ basis: 'goods', overBudget: 'warn' });
    const whole = await budget(site.id, '1000000');
    const { approvalId } = await asked(site.id, tiles);
    // Approved over the budget: it goes ahead, recorded against the budget.
    expect((await decide(partner(), approvalId)).response.status).toBe(200);
    expect((await figures(whole.id)).availablePaise).toBe('-200000');
    expect(await audited('commerce.budget.exceeded')).toEqual([
      {
        aggregateId: whole.id,
        after: {
          sourceKind: 'approval',
          sourceId: approvalId,
          basis: 'goods',
          chargePaise: TWELVE_LISTED,
          overPaise: '200000',
        },
      },
    ]);
    // Back to refusing: the next one over is refused again.
    await budgetPolicy({ overBudget: 'refuse' });
    const second = await asked(site.id, tiles);
    const refused = await decide(partner(), second.approvalId);
    expect([refused.response.status, code(refused)]).toEqual([409, 'BUDGET_EXCEEDED']);
  });

  it('records a checkout placed over a budget with the checkout', async () => {
    const { site, tiles } = await firmWithSite();
    await budgetPolicy({ basis: 'goods', overBudget: 'warn' });
    const whole = await budget(site.id, '1000000');
    await buyForFirm(owner());
    await addLine(owner(), tiles, 12);
    const placed = await checkOut(owner(), site.id);
    expect(placed.response.status, JSON.stringify(placed.error)).toBe(201);
    expect((await figures(whole.id)).availablePaise).toBe('-80000');
    expect(await audited('commerce.budget.exceeded')).toMatchObject([
      {
        aggregateId: whole.id,
        after: { sourceKind: 'checkout', sourceId: placed.data!.checkout.id, overPaise: '80000' },
      },
    ]);
  });
});

describe('requests waiting for approval (Q21)', () => {
  it('shows them and warns the approver when together they pass the budget', async () => {
    const { site, tiles } = await firmWithSite();
    await policy();
    await budgetPolicy({ basis: 'goods' });
    const whole = await budget(site.id, '2000000');
    const first = await asked(site.id, tiles);
    await asked(site.id, tiles);
    expect(await figures(whole.id)).toMatchObject({
      requestedPaise: '2400000',
      availablePaise: '2000000',
      afterWaitingPaise: '-400000',
    });
    // Its approver sees what is left were the others approved too.
    const seen = await impact(owner(), first.approvalId);
    expect(seen.data?.budgets).toMatchObject([
      { id: whole.id, figures: { availablePaise: '800000', afterWaitingPaise: '-400000' } },
    ]);
  });

  it('holds them in the order asked where the business says so', async () => {
    const { site, tiles } = await firmWithSite();
    await policy();
    await budgetPolicy({ basis: 'goods', waitingRequests: 'held' });
    const whole = await budget(site.id, '2000000');
    const first = await asked(site.id, tiles);
    expect((await figures(whole.id)).availablePaise).toBe('800000');
    h.clock.advance(60_000);
    const second = await asked(site.id, tiles);
    expect((await figures(whole.id)).availablePaise).toBe('-400000');
    // The later request waits behind the earlier one's hold.
    const later = await decide(partner(), second.approvalId);
    expect([later.response.status, code(later)]).toEqual([409, 'BUDGET_EXCEEDED']);
    expect((await decide(partner(), first.approvalId)).response.status).toBe(200);
    // A purchase that needs no approval meets the waiting request's hold as well.
    await policy({ enabled: false });
    await buyForFirm(owner());
    await addLine(owner(), tiles, 1);
    const placed = await checkOut(owner(), site.id);
    expect([placed.response.status, code(placed)]).toEqual([409, 'BUDGET_EXCEEDED']);
  });
});

describe('what an overspend covers (Q22)', () => {
  it('raises the ceiling for its one named request only', async () => {
    const { site, tiles } = await firmWithSite();
    await policy();
    await budgetPolicy({ basis: 'goods' });
    const whole = await budget(site.id, '1000000');
    const first = await asked(site.id, tiles);
    const second = await asked(site.id, tiles);
    // A request is named, and it must buy what the budget covers.
    const unnamed = await askOverspend(purchaser(), whole.id, '200000');
    expect([unnamed.response.status, code(unnamed)]).toEqual([422, 'BUDGET_INVALID']);
    const ask = await askOverspend(purchaser(), whole.id, '200000', first.approvalId);
    expect(ask.response.status, JSON.stringify(ask.error)).toBe(201);
    expect(ask.data).toMatchObject({ approvalId: first.approvalId, status: 'pending' });
    expect((await decideOverspend(owner(), ask.data!.id)).data?.status).toBe('approved');
    expect(await figures(whole.id)).toMatchObject({
      overspendPaise: '0',
      namedOverspendPaise: '200000',
      ceilingPaise: '1000000',
    });
    // Another request takes nothing from it.
    const other = await decide(partner(), second.approvalId);
    expect([other.response.status, code(other)]).toEqual([409, 'BUDGET_EXCEEDED']);
    expect((await decide(partner(), first.approvalId)).response.status).toBe(200);
  });

  it('ends waiting overspends when the business changes what they cover', async () => {
    const { site, tiles } = await firmWithSite();
    await policy();
    await budgetPolicy({ basis: 'goods' });
    const whole = await budget(site.id, '1000000');
    const { approvalId } = await asked(site.id, tiles);
    const named = await askOverspend(purchaser(), whole.id, '200000', approvalId);
    await budgetPolicy({ overspendScope: 'version' });
    const late = await decideOverspend(owner(), named.data!.id);
    expect([late.response.status, code(late)]).toEqual([409, 'OVERSPEND_DECIDED']);
    // For the version now: naming a request is refused, and one for the version raises it all.
    const wrong = await askOverspend(purchaser(), whole.id, '200000', approvalId);
    expect([wrong.response.status, code(wrong)]).toEqual([422, 'BUDGET_INVALID']);
    const version = await askOverspend(purchaser(), whole.id, '200000');
    expect((await decideOverspend(owner(), version.data!.id)).data?.status).toBe('approved');
    expect((await figures(whole.id)).ceilingPaise).toBe('1200000');
  });
});

describe('who sets budgets (Q23)', () => {
  it('lets a named approver set one for their site within their limit, where allowed', async () => {
    const { site } = await firmWithSite();
    await policy({ approvers: [{ userId: MEMBER_ID, limitPaise: '1000000', contextIds: null }] });
    const body = { contextId: site.id, categoryId: null, amountPaise: '1000000' };
    const owners = await setBudget(member(), body);
    expect([owners.response.status, code(owners)]).toEqual([403, 'BUDGET_NOT_YOURS']);
    await budgetPolicy({ setBy: 'approvers' });
    expect((await readBudgetPolicy(member())).data?.maySetBudgets).toBe(true);
    const over = await setBudget(member(), { ...body, amountPaise: '1000001' });
    expect([over.response.status, code(over)]).toEqual([403, 'BUDGET_OVER_LIMIT']);
    const notNamed = await setBudget(purchaser(), body);
    expect([notNamed.response.status, code(notNamed)]).toEqual([403, 'BUDGET_NOT_YOURS']);
    const made = await setBudget(member(), body);
    expect(made.response.status, JSON.stringify(made.error)).toBe(201);
    // Raising it past their limit is the owners' to do.
    const raise = await member().POST('/v1/orgs/{orgId}/budgets/{budgetId}/revisions', {
      params: { path: { orgId: ORG_T, budgetId: made.data!.id } },
      body: { version: 1, amountPaise: '5000000' },
    });
    expect([raise.response.status, code(raise)]).toEqual([403, 'BUDGET_OVER_LIMIT']);
    const [set] = await audited('commerce.budget.set');
    expect(set?.after).toMatchObject({ as: 'delegate' });
  });

  it('keeps an approver to their own sites', async () => {
    const { site } = await firmWithSite();
    const other = await purchaser().POST('/v1/orgs/{orgId}/procurement-contexts', {
      ...at,
      body: { name: 'Villa F' } as never,
    });
    expect(other.response.status, JSON.stringify(other.error)).toBe(201);
    await policy({
      approvers: [{ userId: MEMBER_ID, limitPaise: null, contextIds: [other.data!.id] }],
    });
    await budgetPolicy({ setBy: 'approvers' });
    const res = await setBudget(member(), {
      contextId: site.id,
      categoryId: null,
      amountPaise: '1000',
    });
    expect([res.response.status, code(res)]).toEqual([403, 'BUDGET_OTHER_SITE']);
  });
});

describe('receivers and overspends (Q25)', () => {
  it('keeps a receiver named as an approver from deciding, unless the business allows it', async () => {
    const { site } = await firmWithSite();
    await policy({ approvers: [{ userId: RECEIVER_ID, limitPaise: null, contextIds: null }] });
    await budgetPolicy({ overspendScope: 'version', setBy: 'approvers' });
    const whole = await budget(site.id, '1000000');
    const ask = await askOverspend(purchaser(), whole.id, '50000');
    expect(ask.response.status, JSON.stringify(ask.error)).toBe(201);
    const listed = await receiver().GET('/v1/orgs/{orgId}/budget-overspends', at);
    expect(listed.data?.overspends).toMatchObject([{ id: ask.data!.id, mayDecide: false }]);
    const kept = await decideOverspend(receiver(), ask.data!.id);
    expect([kept.response.status, code(kept), details(kept)?.reason]).toEqual([
      403,
      'OVERSPEND_NOT_YOURS',
      'receiver',
    ]);
    // Nor does a receiver set budgets while receivers are kept out.
    expect((await readBudgetPolicy(receiver())).data?.maySetBudgets).toBe(false);
    await budgetPolicy({ receiversDecide: true });
    expect((await decideOverspend(receiver(), ask.data!.id)).data).toMatchObject({
      status: 'approved',
      decidedAs: 'delegate',
    });
    const rows = await h.service.db
      .select({ action: auditLog.action })
      .from(auditLog)
      .where(eq(auditLog.aggregateId, ask.data!.id));
    expect(rows.map((r) => r.action).sort()).toEqual(
      ['commerce.budget_overspend.approved', 'commerce.budget_overspend.requested'].sort(),
    );
  });
});
