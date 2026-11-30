// A business's budgets (docs/design/purchasing.md §10; plan TD-14): set by those who keep its
// approval policy, for a site or a category under it, in versions; a purchase for the site counts
// once at each stage (asked for approval, approved, placed, received) and a cancelled order frees
// only what was not received; approving or placing over a budget is refused, also when two race
// for what is left, until an overspend is authorized under TD-05's policy or the budget raised;
// nothing crosses businesses. These run on TD-14's first choices (§10.8: goods before GST, an
// overspend for the budget's version); budget-policies.test.ts runs the others.
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  auditLog,
  commerceBudgetCommitments,
  commerceBudgets,
  commerceCartBuyers,
  commerceCheckouts,
  commerceStockReservations,
} from './schema';
import { createBudgetLedger, createBudgetPolicies } from '../src/modules/commerce';
import {
  at,
  budgetFixtures,
  code,
  details,
  keyed,
  MEMBER_ID,
  OWNER_ID,
  ofBudget,
  ofOverspend,
  TWELVE_LISTED,
  TWELVE_PLACED,
  type Client,
} from './budget-fixtures';
import { SELLER } from './commerce-fixtures';
import { ORG_A, ORG_T, STALE_SESSIONS, startHarness, type Harness } from './harness';

let h: Harness;
const {
  m,
  owner,
  partner,
  purchaser,
  member,
  stranger,
  firmWithSite,
  setting,
  setBudget,
  budget,
  readBudget,
  figures,
  addLine,
  buyForFirm,
  checkOut,
  policy,
  asked,
  decide,
  take,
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
  // The harness keeps whom a cart is bought for across tests: each starts buying for themselves.
  await h.service.db.delete(commerceCartBuyers);
  m.reset();
  STALE_SESSIONS.clear();
  // TD-14's first choices, as Ops would set them for every business (§10.8).
  await setting('commerce.budgets.basis', 'goods');
  await setting('commerce.budgets.overspend_scope', 'version');
});

describe('budgets are kept by those who keep the policy (B1)', () => {
  it('sets one per site and category, in versions, refusing others and duplicates', async () => {
    const { site, tilesId } = await firmWithSite();
    const body = { contextId: site.id, categoryId: null, amountPaise: '5000000' };
    expect((await setBudget(purchaser(), body)).response.status).toBe(403);
    expect((await setBudget(member(), body)).response.status).toBe(403);
    expect((await setBudget(stranger(), body)).response.status).toBe(403);

    const whole = await setBudget(owner(), { ...body, note: 'Phase 1' });
    expect(whole.response.status, JSON.stringify(whole.error)).toBe(201);
    expect(whole.data).toMatchObject({
      contextId: site.id,
      categoryId: null,
      status: 'open',
      version: 1,
      amountPaise: '5000000',
      figures: { availablePaise: '5000000', committedPaise: '0', receivedPaise: '0' },
      versions: [{ version: 1, amountPaise: '5000000', note: 'Phase 1', savedBy: OWNER_ID }],
    });
    const again = await setBudget(owner(), body);
    expect([again.response.status, code(again)]).toEqual([409, 'BUDGET_EXISTS']);
    await budget(site.id, '2000000', tilesId);
    // A category the catalogue does not have, a site that is not the firm's: refused.
    const unknown = await setBudget(owner(), {
      ...body,
      categoryId: 'cat_01M4T0000000000000000N0NE0',
    });
    expect([unknown.response.status, code(unknown)]).toEqual([422, 'BUDGET_INVALID']);
    const elsewhere = await setBudget(owner(), {
      ...body,
      contextId: 'pcx_01M4T0000000000000000N0NE0',
    });
    expect([elsewhere.response.status, code(elsewhere)]).toEqual([422, 'BUDGET_INVALID']);

    // Every member reads them; another business does not.
    const listed = await member().GET('/v1/orgs/{orgId}/budgets', at);
    expect(listed.data?.budgets.map((x) => x.categoryId).sort()).toEqual([null, tilesId].sort());
    expect((await stranger().GET('/v1/orgs/{orgId}/budgets', at)).response.status).toBe(403);

    // Revised on the version seen; the same member repeating it gets the version written.
    const revise = (version: number, amountPaise: string) =>
      owner().POST('/v1/orgs/{orgId}/budgets/{budgetId}/revisions', {
        ...ofBudget(whole.data!.id),
        body: { version, amountPaise },
      });
    expect((await revise(1, '6000000')).data).toMatchObject({ version: 2, amountPaise: '6000000' });
    expect((await revise(1, '6000000')).data).toMatchObject({ version: 2 });
    const behind = await revise(1, '7000000');
    expect([behind.response.status, code(behind)]).toEqual([409, 'BUDGET_CHANGED']);
    const closed = await owner().POST('/v1/orgs/{orgId}/budgets/{budgetId}/close', {
      ...ofBudget(whole.data!.id),
      body: { version: 2 },
    });
    expect(closed.data).toMatchObject({ status: 'closed', figures: null });
    // Closed, the site may have a new one.
    expect((await setBudget(owner(), body)).response.status).toBe(201);
    const audited = await h.service.db
      .select({ action: auditLog.action })
      .from(auditLog)
      .where(eq(auditLog.aggregateId, whole.data!.id));
    expect(audited.map((a) => a.action).sort()).toEqual(
      ['commerce.budget.closed', 'commerce.budget.revised', 'commerce.budget.set'].sort(),
    );
  });

  it('never shows or changes another business’s budget by its id', async () => {
    const { site } = await firmWithSite();
    const mine = await budget(site.id, '1000000');
    // Another business's budget, written as if it had one: the firm's routes do not find it.
    await h.service.db
      .update(commerceBudgets)
      .set({ buyerOrgId: ORG_A })
      .where(eq(commerceBudgets.id, mine.id));
    expect(
      (await owner().GET('/v1/orgs/{orgId}/budgets/{budgetId}', ofBudget(mine.id))).response.status,
    ).toBe(404);
    expect((await askOverspend(purchaser(), mine.id, '1000')).response.status).toBe(404);
  });
});

describe('each stage of a purchase counted once (B2 to B4)', () => {
  it('moves a purchase from requested to approved to committed, and back when it lapses', async () => {
    const { site, tiles, tilesId, adhesivesId } = await firmWithSite();
    await policy();
    const tileBudget = await budget(site.id, '2000000', tilesId);
    const glueBudget = await budget(site.id, '500000', adhesivesId);
    const { purchaseId, approvalId } = await asked(site.id, tiles);
    expect(await figures(tileBudget.id)).toMatchObject({
      requestedPaise: TWELVE_LISTED,
      approvedPaise: '0',
      availablePaise: '2000000',
    });

    expect((await decide(partner(), approvalId)).response.status).toBe(200);
    expect(await figures(tileBudget.id)).toMatchObject({
      requestedPaise: '0',
      approvedPaise: TWELVE_LISTED,
      availablePaise: '800000',
    });
    // The approval's goods are tiles: the adhesive's budget is untouched.
    expect((await figures(glueBudget.id)).availablePaise).toBe('500000');
    // An approver sees what approving did to each budget it touches.
    const impact = await owner().GET('/v1/orgs/{orgId}/purchase-approvals/{approvalId}/budgets', {
      params: { path: { orgId: ORG_T, approvalId } },
    });
    expect(impact.data?.budgets).toMatchObject([
      { id: tileBudget.id, chargePaise: TWELVE_LISTED, figures: { availablePaise: '800000' } },
    ]);

    // Placed: the approval is used and its order counts in its place, at the price paid.
    expect((await take(owner(), purchaseId)).response.status).toBe(200);
    const placed = await checkOut(owner(), site.id);
    expect(placed.response.status, JSON.stringify(placed.error)).toBe(201);
    expect(await figures(tileBudget.id)).toMatchObject({
      approvedPaise: '0',
      committedPaise: TWELVE_PLACED,
      openPaise: TWELVE_PLACED,
      availablePaise: '920000',
    });

    // Given up before paying: the order frees what it held; the approval stands again.
    const given = await owner().POST('/v1/checkouts/{id}/cancel', {
      params: { path: { id: placed.data!.checkout.id } },
    });
    expect(given.response.status, JSON.stringify(given.error)).toBe(200);
    expect(await figures(tileBudget.id)).toMatchObject({
      approvedPaise: TWELVE_LISTED,
      committedPaise: '0',
      availablePaise: '800000',
    });
  });

  it('uses up an approval the checkout no longer needs, so it is not counted beside the order', async () => {
    const { site, tiles } = await firmWithSite();
    // Asked at the list price (₹12,000), placed at the gold tier's (₹10,800): under the amount.
    await policy({ approvalFromPaise: '1100000' });
    const whole = await budget(site.id, '2000000');
    const { purchaseId, approvalId } = await asked(site.id, tiles);
    expect((await decide(partner(), approvalId)).response.status).toBe(200);
    expect((await take(owner(), purchaseId)).response.status).toBe(200);
    const placed = await checkOut(owner(), site.id);
    expect(placed.response.status, JSON.stringify(placed.error)).toBe(201);
    const approval = await owner().GET('/v1/orgs/{orgId}/purchase-approvals/{approvalId}', {
      params: { path: { orgId: ORG_T, approvalId } },
    });
    expect(approval.data).toMatchObject({
      status: 'used',
      usedCheckoutId: placed.data!.checkout.id,
    });
    expect(await figures(whole.id)).toMatchObject({
      approvedPaise: '0',
      committedPaise: TWELVE_PLACED,
      availablePaise: '920000',
    });
  });

  it('frees on cancellation only what was not received (through TD-10’s receipts port)', async () => {
    const { site, tiles } = await firmWithSite();
    const whole = await budget(site.id, '5000000');
    await buyForFirm(owner());
    await addLine(owner(), tiles, 12);
    const placed = await checkOut(owner(), site.id);
    expect(placed.response.status, JSON.stringify(placed.error)).toBe(201);
    await m.pay(placed.data!.checkout);
    const [orderId] = placed.data!.checkout.orders.map((o) => o.id);
    // TD-10's receipts, as the lane wires them: half the boxes accepted at the site.
    const ledger = createBudgetLedger({
      db: h.service.db,
      clock: h.clock,
      settings: h.deps.settings,
      ports: { variants: async () => [] },
      policies: createBudgetPolicies({
        db: h.service.db,
        clock: h.clock,
        settings: h.deps.settings,
      }),
      receipts: {
        receivedUnits: async () => new Map([[`${orderId}:1`, { accepted: 6, notShipped: 0 }]]),
      },
    });
    const read = async () =>
      (await ledger.figures(ORG_T, site.id)).find((f) => f.budget.id === whole.id)!.standing;
    expect(await read()).toMatchObject({
      committedPaise: BigInt(TWELVE_PLACED),
      receivedPaise: 540_000n,
      openPaise: 540_000n,
    });
    // The commerce's own port reads goods receiving: nothing was received at the site yet.
    expect((await figures(whole.id)).receivedPaise).toBe('0');

    const pos = await owner().GET('/v1/orgs/{orgId}/purchase-orders', at);
    const po = pos.data!.purchaseOrders.find((p) => p.orderId === orderId)!;
    const cancelled = await owner().POST(
      '/v1/orgs/{orgId}/purchase-orders/{purchaseOrderId}/cancel',
      {
        params: { path: { orgId: ORG_T, purchaseOrderId: po.id } },
        body: { revision: 1, reason: 'Bought elsewhere.' },
      },
    );
    expect(cancelled.response.status, JSON.stringify(cancelled.error)).toBe(200);
    // What was received stays spent; the open rest is released, once.
    expect(await read()).toMatchObject({ committedPaise: 540_000n, openPaise: 0n });
    expect((await figures(whole.id)).committedPaise).toBe('0');
    // Written once per order line, whatever happened since.
    const rows = await h.service.db
      .select()
      .from(commerceBudgetCommitments)
      .where(eq(commerceBudgetCommitments.sourceId, orderId!));
    expect(rows).toHaveLength(1);
  });
});

/** Any route by its template (TD-10's receiving), as goods-receiving.test.ts calls them. */
type Answer = { response: Response; error?: unknown; data?: unknown };
const call = (who: Client, path: string, pathParams: Record<string, string>, body: unknown) =>
  (who.POST as (p: string, o: unknown) => Promise<Answer>).call(who, path, {
    params: { path: pathParams, ...keyed() },
    body,
  });
const ok = (res: Answer) => {
  expect(res.response.status, JSON.stringify(res.error)).toBe(200);
  return res.data as { parts: { id: string }[]; receipts: { id: string }[] };
};
const counted = (n: number, held = 0) => ({
  lineNo: 1,
  counted: n,
  accepted: n - held,
  damaged: 0,
  rejected: 0,
  held,
});

/**
 * 100 boxes for the site at the gold tier's ₹900 (₹90,000 committed), paid and accepted by the
 * seller, who delivers them itself, so it may send them in parts (goods-receiving.md R1).
 */
async function sentInParts() {
  const { site, tiles } = await firmWithSite();
  const whole = await budget(site.id, '20000000');
  await buyForFirm(owner());
  await addLine(owner(), tiles, 100);
  const placed = await checkOut(owner(), site.id);
  expect(placed.response.status, JSON.stringify(placed.error)).toBe(201);
  await m.pay(placed.data!.checkout);
  const orderId = placed.data!.checkout.orders[0]!.id;
  const seller = h.client('seller-owner');
  const accepted = await seller.POST('/v1/orgs/{orgId}/seller-orders/{id}/accept', {
    params: { path: { orgId: SELLER, id: orderId } },
    body: { promisedDate: '2026-10-20' },
  });
  expect(accepted.response.status, JSON.stringify(accepted.error)).toBe(200);
  const at = { orgId: SELLER, id: orderId };
  const send = async (quantity: number) =>
    ok(
      await call(seller, '/v1/orgs/{orgId}/seller-orders/{id}/parts', at, {
        lines: [{ lineNo: 1, quantity }],
        vehicleNumber: 'KA01AB1234',
      }),
    ).parts.at(-1)!.id;
  const receive = async (dispatchId: string, lines: unknown[]) =>
    ok(
      await call(
        h.client('trade-receiver'),
        '/v1/orgs/{orgId}/receiving/{orderId}/receipts',
        { orgId: ORG_T, orderId },
        { dispatchId, receivedAt: h.clock.now().toISOString(), lines, photoIds: [] },
      ),
    );
  const closeRest = async () =>
    ok(
      await call(seller, '/v1/orgs/{orgId}/seller-orders/{id}/parts/close', at, {
        reason: 'The kiln batch ran out.',
      }),
    );
  return { whole, orderId, send, receive, closeRest };
}

describe('what was received, from TD-10’s receipts (B4, batch 10)', () => {
  it('follows a partial receipt of 60 of 100 and its correction, never counting twice', async () => {
    const { whole, orderId, send, receive } = await sentInParts();
    expect(await figures(whole.id)).toMatchObject({
      committedPaise: '9000000',
      receivedPaise: '0',
      openPaise: '9000000',
    });
    // The seller sends 60; the site counts and accepts 50 of them.
    const partId = await send(60);
    const got = await receive(partId, [counted(50)]);
    expect(await figures(whole.id)).toMatchObject({
      committedPaise: '9000000',
      receivedPaise: '4500000',
      openPaise: '4500000',
      availablePaise: '11000000',
    });
    // Corrected to 60 accepted: the new version replaces the first, it is not added to it.
    ok(
      await call(
        h.client('trade-receiver'),
        '/v1/orgs/{orgId}/receiving/{orderId}/receipts/{receiptId}/corrections',
        { orgId: ORG_T, orderId, receiptId: got.receipts[0]!.id },
        {
          dispatchId: partId,
          receivedAt: h.clock.now().toISOString(),
          lines: [counted(60)],
          photoIds: [],
          reason: 'Ten boxes were behind the tailboard.',
        },
      ),
    );
    expect(await figures(whole.id)).toMatchObject({
      committedPaise: '9000000',
      receivedPaise: '5400000',
      openPaise: '3600000',
    });
  });

  it('counts held goods once an approver releases them, and a second part up to the whole', async () => {
    const { whole, orderId, send, receive } = await sentInParts();
    const first = await send(60);
    // 60 counted, 10 held for inspection: held goods are not received.
    const got = await receive(first, [counted(60, 10)]);
    expect((await figures(whole.id)).receivedPaise).toBe('4500000');
    ok(
      await call(
        owner(),
        '/v1/orgs/{orgId}/receiving/{orderId}/receipts/{receiptId}/inspections',
        { orgId: ORG_T, orderId, receiptId: got.receipts[0]!.id },
        { lineNo: 1, decision: 'accept', quantity: 10, note: 'Shade checked against the sample.' },
      ),
    );
    expect((await figures(whole.id)).receivedPaise).toBe('5400000');
    // The other 40 arrive and are accepted: the line is received in full, nothing open.
    await receive(await send(40), [counted(40)]);
    expect(await figures(whole.id)).toMatchObject({
      committedPaise: '9000000',
      receivedPaise: '9000000',
      openPaise: '0',
    });
  });

  it('commits only what was sent once the seller closes the rest (review M1)', async () => {
    const { whole, send, closeRest } = await sentInParts();
    await send(60);
    await closeRest();
    // The 40 the seller will not send free their ₹36,000; the 60 sent stay committed.
    expect(await figures(whole.id)).toMatchObject({
      committedPaise: '5400000',
      openPaise: '5400000',
      receivedPaise: '0',
    });
  });
});

describe('a purchase over a budget (B5)', () => {
  it('is refused before anything is held, until the budget is raised', async () => {
    const { site, tiles } = await firmWithSite();
    const whole = await budget(site.id, '1000000');
    await buyForFirm(owner());
    await addLine(owner(), tiles, 12);
    const over = await checkOut(owner(), site.id);
    expect([over.response.status, code(over)]).toEqual([409, 'BUDGET_EXCEEDED']);
    expect(details(over)?.budgets).toEqual([
      {
        budgetId: whole.id,
        contextId: site.id,
        categoryId: null,
        chargePaise: TWELVE_PLACED,
        availablePaise: '-80000',
        overPaise: '80000',
      },
    ]);
    expect(await h.service.db.select().from(commerceCheckouts)).toEqual([]);
    expect(await h.service.db.select().from(commerceStockReservations)).toEqual([]);

    // Ops switch enforcement off: budgets are counted and shown, nothing is refused.
    const off = await h.client('staff-settings').POST('/admin/settings/{key}/values', {
      params: { path: { key: 'commerce.budgets.enforce' } },
      body: { value: false },
    });
    expect(off.data, JSON.stringify(off.error)).toMatchObject({ status: 'active', value: false });
    const counted = await checkOut(owner(), site.id);
    expect(counted.response.status, JSON.stringify(counted.error)).toBe(201);
    expect((await figures(whole.id)).availablePaise).toBe('-80000');
  });

  it('refuses approving over a budget until an overspend is authorized under the policy', async () => {
    const { site, tiles } = await firmWithSite();
    await policy({ approvers: [{ userId: MEMBER_ID, limitPaise: '100000', contextIds: null }] });
    const whole = await budget(site.id, '1000000');
    const { approvalId } = await asked(site.id, tiles);
    const over = await decide(partner(), approvalId);
    expect([over.response.status, code(over)]).toEqual([409, 'BUDGET_EXCEEDED']);
    expect(details(over)?.budgets?.[0]).toMatchObject({ overPaise: '200000' });

    // Asked by one who prepares; never decided by them, nor by a delegate over their limit.
    expect((await askOverspend(member(), whole.id, '200000')).response.status).toBe(403);
    const ask = await askOverspend(purchaser(), whole.id, '200000');
    expect(ask.response.status, JSON.stringify(ask.error)).toBe(201);
    expect(ask.data).toMatchObject({ status: 'pending', budgetVersion: 1, mayDecide: false });
    // The same ask again answers the one waiting.
    expect((await askOverspend(purchaser(), whole.id, '200000')).data?.id).toBe(ask.data!.id);
    const own = await decideOverspend(purchaser(), ask.data!.id);
    expect([own.response.status, code(own)]).toEqual([403, 'OVERSPEND_OWN_REQUEST']);
    const small = await decideOverspend(member(), ask.data!.id);
    expect([small.response.status, code(small)]).toEqual([403, 'OVERSPEND_OVER_LIMIT']);
    const listed = await owner().GET('/v1/orgs/{orgId}/budget-overspends', at);
    expect(listed.data?.overspends).toMatchObject([{ id: ask.data!.id, mayDecide: true }]);
    const given = await decideOverspend(owner(), ask.data!.id);
    expect(given.data).toMatchObject({
      status: 'approved',
      decidedBy: OWNER_ID,
      decidedAs: 'owner',
    });
    expect(await figures(whole.id)).toMatchObject({
      overspendPaise: '200000',
      ceilingPaise: '1200000',
    });

    expect((await decide(partner(), approvalId)).response.status).toBe(200);
    expect((await figures(whole.id)).availablePaise).toBe('0');
    // A revision is a new decision: the overspend stays with the version it raised.
    await owner().POST('/v1/orgs/{orgId}/budgets/{budgetId}/revisions', {
      ...ofBudget(whole.id),
      body: { version: 1, amountPaise: '1500000' },
    });
    expect(await figures(whole.id)).toMatchObject({ overspendPaise: '0', ceilingPaise: '1500000' });
  });

  it('reads a delegate’s limit against all the overspend authorized on the version', async () => {
    const { site } = await firmWithSite();
    await policy({ approvers: [{ userId: MEMBER_ID, limitPaise: '100000', contextIds: null }] });
    const whole = await budget(site.id, '1000000');
    const first = await askOverspend(purchaser(), whole.id, '100000');
    expect((await decideOverspend(member(), first.data!.id)).data?.status).toBe('approved');
    // A second part would take the delegate past their limit: an owner decides it.
    const second = await askOverspend(purchaser(), whole.id, '50000');
    const split = await decideOverspend(member(), second.data!.id);
    expect([split.response.status, code(split)]).toEqual([403, 'OVERSPEND_OVER_LIMIT']);
    expect((await decideOverspend(owner(), second.data!.id)).data?.status).toBe('approved');
    expect((await figures(whole.id)).ceilingPaise).toBe('1150000');
  });

  it('ends an overspend request still waiting when its budget is revised', async () => {
    const { site } = await firmWithSite();
    const whole = await budget(site.id, '1000000');
    const ask = await askOverspend(purchaser(), whole.id, '50000');
    await owner().POST('/v1/orgs/{orgId}/budgets/{budgetId}/revisions', {
      ...ofBudget(whole.id),
      body: { version: 1, amountPaise: '1100000' },
    });
    expect((await readBudget(whole.id)).overspends).toMatchObject([
      { id: ask.data!.id, status: 'stale' },
    ]);
    const late = await decideOverspend(owner(), ask.data!.id);
    expect([late.response.status, code(late)]).toEqual([409, 'OVERSPEND_DECIDED']);
    // Withdrawn by its requester, never by a member who neither asked nor owns.
    const next = await askOverspend(purchaser(), whole.id, '50000');
    const withdraw = (who: Client) =>
      who.POST(
        '/v1/orgs/{orgId}/budget-overspends/{overspendId}/withdraw',
        ofOverspend(next.data!.id),
      );
    expect((await withdraw(member())).response.status).toBe(403);
    expect((await withdraw(purchaser())).data?.status).toBe('withdrawn');
  });
});

describe('two purchases racing for what is left (B5)', () => {
  it('lets one of two concurrent approvals spend the same remaining budget', async () => {
    const { site, tiles } = await firmWithSite();
    await policy();
    await budget(site.id, '2000000');
    const first = await asked(site.id, tiles);
    const second = await asked(site.id, tiles);
    const results = await Promise.all([
      decide(partner(), first.approvalId),
      decide(owner(), second.approvalId),
    ]);
    expect(results.map((r) => r.response.status).sort()).toEqual([200, 409]);
    expect(results.map(code).filter(Boolean)).toEqual(['BUDGET_EXCEEDED']);
  });

  it('lets one of two concurrent checkouts place against the same remaining budget', async () => {
    const { site, tiles } = await firmWithSite();
    const whole = await budget(site.id, '1500000');
    for (const who of [owner(), partner()]) {
      await buyForFirm(who);
      await addLine(who, tiles, 12);
    }
    const results = await Promise.all([checkOut(owner(), site.id), checkOut(partner(), site.id)]);
    expect(results.map((r) => r.response.status).sort()).toEqual([201, 409]);
    expect(results.map(code).filter(Boolean)).toEqual(['BUDGET_EXCEEDED']);
    expect(await figures(whole.id)).toMatchObject({
      committedPaise: TWELVE_PLACED,
      availablePaise: '420000',
    });
    // The refused checkout held nothing past its refusal.
    const held = await h.service.db.select().from(commerceStockReservations);
    expect(held.filter((r) => r.status === 'held').reduce((n, r) => n + r.quantity, 0)).toBe(12);
    expect(await h.service.db.select().from(commerceCheckouts)).toHaveLength(1);
  });
});
